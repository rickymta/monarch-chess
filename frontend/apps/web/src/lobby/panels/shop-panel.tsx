import { Link } from "@tanstack/react-router";
import { Card } from "@/components/ui/card";
import { useMe } from "@/lib/auth";

const LINK = "rounded-md border border-primary px-3 py-2 text-sm font-semibold text-primary";

/** Points balance and shortcuts to the shop and the collection. */
export function ShopPanel() {
  const { me } = useMe();
  return (
    <Card role="region" aria-label="Cửa hàng" className="space-y-3">
      <p className="text-sm">{`Điểm của bạn: ${me ? String(me.points) : "—"}`}</p>
      <div className="flex flex-wrap gap-2">
        <Link to="/cua-hang" className={LINK}>
          Vào cửa hàng
        </Link>
        <Link to="/bo-suu-tap" className={LINK}>
          Bộ sưu tập
        </Link>
      </div>
    </Card>
  );
}
