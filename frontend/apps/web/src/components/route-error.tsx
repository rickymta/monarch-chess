import { useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { errorMessage } from "@/lib/errors";

/** Default route error view: Vietnamese message plus a retry button. */
export function RouteError({ error }: { error: unknown }) {
  const router = useRouter();
  return (
    <Card className="mx-auto mt-10 max-w-md text-center">
      <p className="mb-4">{errorMessage(error)}</p>
      <Button onClick={() => void router.invalidate()}>Thử lại</Button>
    </Card>
  );
}
