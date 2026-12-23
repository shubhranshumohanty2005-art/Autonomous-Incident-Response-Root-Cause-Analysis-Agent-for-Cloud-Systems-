"""Service dependency graph built from config + observed Tempo trace edges."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field


@dataclass
class DependencyGraph:
    """Directed caller -> callee dependency graph used for RCA blast-radius & position scoring."""

    edges: dict[str, set[str]] = field(default_factory=dict)
    reverse_edges: dict[str, set[str]] = field(default_factory=dict)
    nodes: set[str] = field(default_factory=set)

    def add_node(self, service: str) -> None:
        clean = service.strip()
        if not clean:
            return
        self.nodes.add(clean)
        self.edges.setdefault(clean, set())
        self.reverse_edges.setdefault(clean, set())

    def add_edge(self, caller: str, callee: str) -> None:
        src = caller.strip()
        dst = callee.strip()
        if not src or not dst or src == dst:
            return
        self.add_node(src)
        self.add_node(dst)
        self.edges[src].add(dst)
        self.reverse_edges[dst].add(src)

    @classmethod
    def from_config_and_traces(
        cls,
        service_dependencies: Mapping[str, Sequence[str]] | None = None,
        trace_edges: Sequence[tuple[str, str]] | None = None,
    ) -> DependencyGraph:
        """Build a graph combining static service config and live Tempo trace edges."""
        graph = cls()
        for svc, deps in (service_dependencies or {}).items():
            graph.add_node(svc)
            for dep in deps:
                graph.add_edge(svc, dep)
        for caller, callee in trace_edges or ():
            graph.add_edge(caller, callee)
        return graph

    def upstream_callers(self, service: str) -> set[str]:
        """Return all transitive upstream callers impacted if ``service`` fails."""
        visited: set[str] = set()
        queue: deque[str] = deque(self.reverse_edges.get(service, ()))
        while queue:
            curr = queue.popleft()
            if curr in visited or curr == service:
                continue
            visited.add(curr)
            for parent in self.reverse_edges.get(curr, ()):
                if parent not in visited:
                    queue.append(parent)
        return visited

    def downstream_dependencies(self, service: str) -> set[str]:
        """Return all transitive downstream dependencies called by ``service``."""
        visited: set[str] = set()
        queue: deque[str] = deque(self.edges.get(service, ()))
        while queue:
            curr = queue.popleft()
            if curr in visited or curr == service:
                continue
            visited.add(curr)
            for child in self.edges.get(curr, ()):
                if child not in visited:
                    queue.append(child)
        return visited

    def graph_position_score(
        self,
        service: str,
        alerting_services: Sequence[str],
    ) -> float:
        """Score how plausibly ``service`` is a root dependency of ``alerting_services``.

        In microservice cascades, deeper downstream dependencies that are depended on by
        multiple alerting callers score higher than edge/gateway callers.
        """
        if service not in self.nodes:
            return 0.25 if service in alerting_services else 0.0

        alert_set = set(alerting_services)
        if not alert_set:
            # No alert set: prefer services with more upstream dependents.
            upstream_count = len(self.upstream_callers(service))
            denom = max(1, len(self.nodes) - 1)
            return round(min(1.0, 0.3 + 0.7 * (upstream_count / denom)), 4)

        impacted_callers = self.upstream_callers(service) & alert_set
        downstream_alerting = self.downstream_dependencies(service) & alert_set

        # If a service has alerting downstream deps and NO alerting upstream callers,
        # it is more likely a victim/symptom than the root culprit.
        caller_ratio = len(impacted_callers) / max(1, len(alert_set))
        symptom_penalty = 0.25 if (downstream_alerting and not impacted_callers) else 0.0
        leaf_bonus = 0.25 if (service in alert_set and not downstream_alerting) else 0.0
        base = 0.40 if service in alert_set else 0.20

        raw = base + 0.50 * caller_ratio + leaf_bonus - symptom_penalty
        return round(max(0.0, min(1.0, raw)), 4)
