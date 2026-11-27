import { Button } from "@/components/ui/button";

/** Vietnamese fallback for any render/loader error in a route. */
export function RouteError() {
  return (
    <div className="grid min-h-[50vh] place-items-center p-4 text-center text-foreground">
      <div>
        <h1 className="mb-2 font-heading text-2xl text-primary">Đã có lỗi, vui lòng thử lại.</h1>
        <Button onClick={() => window.location.reload()}>Tải lại trang</Button>
      </div>
    </div>
  );
}
