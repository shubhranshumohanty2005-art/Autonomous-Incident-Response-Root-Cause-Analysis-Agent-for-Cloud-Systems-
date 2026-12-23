import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui';

export function NotFoundPage() {
  return (
    <div className="max-w-lg mx-auto py-16">
      <EmptyState
        icon={<Compass className="h-6 w-6" aria-hidden="true" />}
        title="Page not found"
        description="The control-room route you requested does not exist."
        action={
          <Link to="/">
            <Button variant="primary" size="sm">
              Return to Overview
            </Button>
          </Link>
        }
      />
    </div>
  );
}
