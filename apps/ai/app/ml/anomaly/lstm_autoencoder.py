"""Tiny PyTorch CPU-only LSTM Autoencoder anomaly detector."""

from __future__ import annotations

import logging
import time
from collections.abc import Sequence
from datetime import datetime
from typing import Any, cast

import numpy as np

from .types import DetectionOutput

logger = logging.getLogger(__name__)


def is_torch_available() -> bool:
    """Return True if PyTorch CPU runtime can be imported in the active environment."""
    try:
        import torch  # noqa: F401

        return True
    except Exception:
        return False


def _build_tiny_lstm_autoencoder(
    input_dim: int,
    hidden_dim: int,
    latent_dim: int,
) -> Any:
    """Construct lightweight sequence autoencoder sized for fast CPU-only laptop inference."""
    import torch
    from torch import nn

    class _TinyLSTMAutoencoder(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.encoder = nn.LSTM(input_dim, hidden_dim, num_layers=1, batch_first=True)
            self.to_latent = nn.Linear(hidden_dim, latent_dim)
            self.from_latent = nn.Linear(latent_dim, hidden_dim)
            self.decoder = nn.LSTM(hidden_dim, hidden_dim, num_layers=1, batch_first=True)
            self.output_layer = nn.Linear(hidden_dim, input_dim)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            seq_len = x.size(1)
            enc_out, _ = self.encoder(x)
            latent = torch.tanh(self.to_latent(enc_out[:, -1, :]))
            dec_in = self.from_latent(latent).unsqueeze(1).repeat(1, seq_len, 1)
            dec_out, _ = self.decoder(dec_in)
            return cast(torch.Tensor, self.output_layer(dec_out))

    return _TinyLSTMAutoencoder()


class LSTMAutoencoderDetector:
    """CPU-only PyTorch LSTM Autoencoder scoring points by sequence reconstruction error."""

    def __init__(
        self,
        *,
        seq_len: int = 16,
        hidden_dim: int = 16,
        latent_dim: int = 8,
        epochs: int = 12,
        learning_rate: float = 0.01,
        threshold_sigma: float = 2.8,
        seed: int = 42,
    ) -> None:
        if seq_len < 4:
            raise ValueError("seq_len must be >= 4")
        self.name = "lstm_autoencoder_cpu"
        self.seq_len = seq_len
        self.hidden_dim = hidden_dim
        self.latent_dim = latent_dim
        self.epochs = epochs
        self.learning_rate = learning_rate
        self.threshold_sigma = threshold_sigma
        self.seed = seed
        self.device_name = "cpu"
        self.params: dict[str, object] = {
            "seq_len": seq_len,
            "hidden_dim": hidden_dim,
            "latent_dim": latent_dim,
            "epochs": epochs,
            "learning_rate": learning_rate,
            "threshold_sigma": threshold_sigma,
            "device": "cpu",
            "seed": seed,
        }

    def detect(
        self,
        values: Sequence[float],
        timestamps: Sequence[datetime] | None = None,
    ) -> DetectionOutput:
        del timestamps
        start = time.perf_counter()
        arr = np.asarray(values, dtype=np.float32)
        n = len(arr)
        if n == 0:
            return DetectionOutput(self.name, [], [], 0.0)
        if n < self.seq_len + 4:
            return DetectionOutput(
                self.name,
                [0.0] * n,
                [0] * n,
                round((time.perf_counter() - start) * 1000.0, 3),
                metadata={"skipped": True, "reason": "series_too_short", "device": "cpu"},
            )

        try:
            import torch
            from torch import nn
        except Exception as exc:
            logger.warning("PyTorch runtime unavailable: %s", exc)
            return DetectionOutput(
                detector_name=self.name,
                scores=[0.0] * n,
                predictions=[0] * n,
                latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
                metadata={"available": False, "device": "cpu", "error": str(exc)},
            )

        device = torch.device("cpu")
        torch.manual_seed(self.seed)
        # Robust scaling using median/MAD so extreme spikes don't crush normal variance.
        med = float(np.median(arr))
        mad = float(np.median(np.abs(arr - med)))
        scale = (mad / 0.6744897501960817) if mad > 1e-6 else max(float(np.std(arr)), 1e-5)
        normed = (arr - med) / scale

        windows = np.stack(
            [normed[i : i + self.seq_len] for i in range(n - self.seq_len + 1)],
            axis=0,
        )[..., np.newaxis]
        tensor_x = torch.from_numpy(windows).to(device)

        # Train unsupervised on the first 40% of windows (no labels ever used).
        train_count = max(8, int(len(tensor_x) * 0.4))
        train_x = tensor_x[:train_count]

        model = _build_tiny_lstm_autoencoder(
            input_dim=1,
            hidden_dim=self.hidden_dim,
            latent_dim=self.latent_dim,
        ).to(device)
        optimizer = torch.optim.Adam(model.parameters(), lr=self.learning_rate)
        loss_fn = nn.MSELoss()

        model.train()
        for _ in range(self.epochs):
            optimizer.zero_grad()
            recon = model(train_x)
            loss = loss_fn(recon, train_x)
            loss.backward()
            optimizer.step()

        model.eval()
        with torch.no_grad():
            all_recon = model(tensor_x)
            win_err = ((all_recon - tensor_x) ** 2).squeeze(-1).cpu().numpy()

        point_sum = np.zeros(n, dtype=np.float64)
        point_cnt = np.zeros(n, dtype=np.float64)
        for i in range(len(win_err)):
            point_sum[i : i + self.seq_len] += win_err[i]
            point_cnt[i : i + self.seq_len] += 1.0
        scores = point_sum / np.maximum(point_cnt, 1.0)

        # Robust threshold from reconstruction error distribution.
        s_med = float(np.median(scores))
        s_mad = float(np.median(np.abs(scores - s_med)))
        s_scale = (
            (s_mad / 0.6744897501960817)
            if s_mad > 1e-8
            else max(float(np.std(scores)), 1e-6)
        )
        threshold = s_med + self.threshold_sigma * s_scale
        preds = (scores >= threshold).astype(int)

        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return DetectionOutput(
            detector_name=self.name,
            scores=[float(s) for s in scores],
            predictions=[int(p) for p in preds],
            latency_ms=round(elapsed_ms, 3),
            metadata={"available": True, "device": "cpu", "threshold": round(threshold, 6)},
        )
