import { Link } from "react-router-dom";
import { ArrowLeft, Compass } from "lucide-react";
import { Button } from "@/components/common/Button";
import { Card } from "@/components/common/Card";

export function NotFoundPage() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-md py-10 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#2b2f48] bg-[#1a1c2a] text-[#a78bfa]">
          <Compass className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold text-white">Page Not Found</h1>
        <p className="mt-1.5 text-sm text-[#8b90a7]">
          The requested workspace route does not exist in AIdeo.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link to="/">
            <Button variant="primary" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to Dashboard
            </Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
