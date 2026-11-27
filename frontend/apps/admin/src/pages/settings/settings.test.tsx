import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminCatalogService,
  AdminSettingsService,
  CatalogItemSchema,
  CatalogKind,
  SettingSchema,
  SystemService,
  type SetBannerRequest,
  type SetMaintenanceRequest,
  type UpdateSettingsRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const items = [
  create(CatalogItemSchema, {
    id: "r1",
    kind: CatalogKind.PIECES_3D,
    name: "Quân thưởng",
    rewardOnly: true,
    enabled: true,
  }),
  create(CatalogItemSchema, {
    id: "r2",
    kind: CatalogKind.BOARD,
    name: "Bàn thưởng",
    rewardOnly: true,
    enabled: false,
  }),
  create(CatalogItemSchema, {
    id: "s1",
    kind: CatalogKind.BOARD,
    name: "Bàn bán",
    price: 100n,
    enabled: true,
  }),
];

const baseSettings: Record<string, JsonValue> = {
  time_controls: [{ initial_seconds: 180, increment_seconds: 0 }],
  win_points: 10,
  daily_win_points_cap: 100,
  elo_daily_games_per_opponent: 3,
  first_move_timeout_seconds: 30,
  disconnect_timeout_seconds: 60,
  room_expiry_minutes: 30,
  level_rewards: [],
  season_rewards: {},
};

function setup(
  opts: {
    onUpdate?: (r: UpdateSettingsRequest) => void;
    onMaintenance?: (r: SetMaintenanceRequest) => void;
    onBanner?: (r: SetBannerRequest) => void;
    updateError?: string;
    maintenance?: boolean;
  } = {},
) {
  return createTestTransport({
    routes: ({ service }) => {
      service(AdminSettingsService, {
        getSettings: () => ({
          settings: Object.entries(baseSettings).map(([key, v]) =>
            create(SettingSchema, { key, value: fromJson(ValueSchema, v) }),
          ),
        }),
        updateSettings: (req) => {
          opts.onUpdate?.(req);
          if (opts.updateError) throw new ConnectError(opts.updateError, Code.InvalidArgument);
          return { settings: req.settings };
        },
        setMaintenance: (req) => {
          opts.onMaintenance?.(req);
          return {
            status: {
              maintenance: req.enabled,
              maintenanceMessage: req.message || "Đang nâng cấp",
              banner: "Chào mùa mới",
            },
          };
        },
        setBanner: (req) => {
          opts.onBanner?.(req);
          return {
            status: {
              maintenance: opts.maintenance ?? false,
              maintenanceMessage: "Đang nâng cấp",
              banner: req.banner,
            },
          };
        },
      });
      service(AdminCatalogService, { listItems: () => ({ items }) });
      service(SystemService, {
        getSystemStatus: () => ({
          maintenance: opts.maintenance ?? false,
          maintenanceMessage: "Đang nâng cấp",
          banner: "Chào mùa mới",
        }),
      });
    },
  });
}

const valueOf = (req: UpdateSettingsRequest, key: string) => {
  const s = req.settings.find((x) => x.key === key);
  return s?.value ? toJson(ValueSchema, s.value) : undefined;
};

describe("admin settings", () => {
  it("saves level rewards with the exact JSON and only lists reward_only items", async () => {
    const calls: UpdateSettingsRequest[] = [];
    renderAdmin("/admin/settings", setup({ onUpdate: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("tab", { name: "Thưởng level" }));
    fireEvent.click(await screen.findByRole("button", { name: "Thêm dòng" }));
    fireEvent.change(screen.getByLabelText("Level 1"), { target: { value: "5" } });
    const select = screen.getByLabelText("Vật phẩm level 1");
    await waitFor(() =>
      expect(within(select).getByRole("option", { name: "Quân thưởng" })).toBeInTheDocument(),
    );
    expect(within(select).queryByRole("option", { name: "Bàn bán" })).toBeNull();
    fireEvent.change(select, { target: { value: "r1" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Cân bằng" } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.settings.map((s) => s.key)).toEqual(["level_rewards"]);
    expect(valueOf(calls[0]!, "level_rewards")).toEqual([{ level: 5, item_id: "r1" }]);
    expect(calls[0]?.reason).toBe("Cân bằng");
  });

  it("blocks save for duplicate level and level below 2", async () => {
    renderAdmin("/admin/settings", setup());
    fireEvent.click(await screen.findByRole("tab", { name: "Thưởng level" }));
    const add = await screen.findByRole("button", { name: "Thêm dòng" });
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText("Level 1"), { target: { value: "1" } });
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("từ 2 trở lên");
  });

  it("blocks save when two level rewards share a level", async () => {
    renderAdmin("/admin/settings", setup());
    fireEvent.click(await screen.findByRole("tab", { name: "Thưởng level" }));
    const add = await screen.findByRole("button", { name: "Thêm dòng" });
    fireEvent.click(add);
    fireEvent.click(add);
    const select1 = screen.getByLabelText("Vật phẩm level 1");
    await waitFor(() =>
      expect(within(select1).getByRole("option", { name: "Quân thưởng" })).toBeInTheDocument(),
    );
    for (const i of [1, 2]) {
      fireEvent.change(screen.getByLabelText(`Level ${i}`), { target: { value: "5" } });
      fireEvent.change(screen.getByLabelText(`Vật phẩm level ${i}`), { target: { value: "r1" } });
    }
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Level 5 bị trùng.");
  });

  it("does not lock the game tab for a stored 246 s time control", async () => {
    baseSettings.time_controls = [{ initial_seconds: 246, increment_seconds: 0 }];
    try {
      const calls: UpdateSettingsRequest[] = [];
      renderAdmin("/admin/settings", setup({ onUpdate: (r) => calls.push(r) }));
      await screen.findByLabelText("Phút thể thức 1");
      expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
      fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu" }));
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(valueOf(calls[0]!, "time_controls")).toEqual([
        { initial_seconds: 246, increment_seconds: 0 },
      ]);
    } finally {
      baseSettings.time_controls = [{ initial_seconds: 180, increment_seconds: 0 }];
    }
  });

  it("locks save and explains when a duplicate time control is added", async () => {
    renderAdmin("/admin/settings", setup());
    fireEvent.click(await screen.findByRole("button", { name: "Thêm thể thức" }));
    fireEvent.change(screen.getByLabelText("Phút thể thức 2"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Giây cộng thêm thể thức 2"), {
      target: { value: "0" },
    });
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Có thể thức trùng nhau.");
    fireEvent.change(screen.getByLabelText("Giây cộng thêm thể thức 2"), {
      target: { value: "2" },
    });
    expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
  });

  it("saves the game tab with every game key", async () => {
    const calls: UpdateSettingsRequest[] = [];
    renderAdmin("/admin/settings", setup({ onUpdate: (r) => calls.push(r) }));
    const field = await screen.findByLabelText("Hết giờ nước đầu (giây)");
    fireEvent.change(field, { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.settings.map((s) => s.key).sort()).toEqual([
      "disconnect_timeout_seconds",
      "first_move_timeout_seconds",
      "room_expiry_minutes",
      "time_controls",
    ]);
    expect(valueOf(calls[0]!, "first_move_timeout_seconds")).toBe(45);
    expect(valueOf(calls[0]!, "time_controls")).toEqual([
      { initial_seconds: 180, increment_seconds: 0 },
    ]);
  });

  it("saves season rewards, omitting tiers set to none", async () => {
    const calls: UpdateSettingsRequest[] = [];
    renderAdmin("/admin/settings", setup({ onUpdate: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("tab", { name: "Thưởng mùa" }));
    const vua = await screen.findByLabelText("Bậc Vua");
    await waitFor(() =>
      expect(within(vua).getByRole("option", { name: "Bàn thưởng" })).toBeInTheDocument(),
    );
    expect(within(vua).getByRole("option", { name: "Không có" })).toBeInTheDocument();
    fireEvent.change(vua, { target: { value: "r2" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(valueOf(calls[0]!, "season_rewards")).toEqual({ vua: "r2" });
  });

  it("shows the backend error and keeps the dialog open when saving fails", async () => {
    renderAdmin("/admin/settings", setup({ updateError: 'Cài đặt "win_points" không hợp lệ.' }));
    fireEvent.click(await screen.findByRole("tab", { name: "Điểm và Elo" }));
    fireEvent.change(await screen.findByLabelText("Điểm mỗi ván thắng"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu" }));
    expect(await screen.findByText('Cài đặt "win_points" không hợp lệ.')).toBeInTheDocument();
  });

  it("turns maintenance on only after confirmation", async () => {
    const calls: SetMaintenanceRequest[] = [];
    renderAdmin("/admin/settings", setup({ onMaintenance: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("tab", { name: "Hệ thống" }));
    expect(await screen.findByText("Bảo trì đang tắt")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Thông điệp bảo trì"), {
      target: { value: "Bảo trì 1 giờ" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bật bảo trì" }));
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận bật bảo trì" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ enabled: true, message: "Bảo trì 1 giờ" });
  });

  it("keeps the maintenance draft when the banner is saved", async () => {
    renderAdmin("/admin/settings", setup());
    fireEvent.click(await screen.findByRole("tab", { name: "Hệ thống" }));
    fireEvent.change(await screen.findByLabelText("Thông điệp bảo trì"), {
      target: { value: "Nháp bảo trì" },
    });
    fireEvent.change(screen.getByLabelText("Banner thông báo"), { target: { value: "Mới" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu banner" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Xác nhận lưu banner" })).toBeNull(),
    );
    expect(screen.getByLabelText("Thông điệp bảo trì")).toHaveValue("Nháp bảo trì");
  });

  it("disables the maintenance message while maintenance is on", async () => {
    renderAdmin("/admin/settings", setup({ maintenance: true }));
    fireEvent.click(await screen.findByRole("tab", { name: "Hệ thống" }));
    expect(await screen.findByLabelText("Thông điệp bảo trì")).toBeDisabled();
  });

  it("turns maintenance off after confirmation and shows current state", async () => {
    const calls: SetMaintenanceRequest[] = [];
    renderAdmin(
      "/admin/settings",
      setup({ maintenance: true, onMaintenance: (r) => calls.push(r) }),
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Hệ thống" }));
    expect(await screen.findByText("Bảo trì đang bật")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tắt bảo trì" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận tắt bảo trì" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.enabled).toBe(false);
  });

  it("saves the banner with a 500 character limit", async () => {
    const calls: SetBannerRequest[] = [];
    renderAdmin("/admin/settings", setup({ onBanner: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("tab", { name: "Hệ thống" }));
    const banner = await screen.findByLabelText("Banner thông báo");
    expect(banner).toHaveAttribute("maxlength", "500");
    await waitFor(() => expect(banner).toHaveValue("Chào mùa mới"));
    fireEvent.change(banner, { target: { value: "Sự kiện mới" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu banner" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.banner).toBe("Sự kiện mới");
  });
});

describe("chat settings tab", () => {
  it("shows defaults for missing keys and saves cleaned words with retention", async () => {
    const calls: UpdateSettingsRequest[] = [];
    renderAdmin("/admin/settings", setup({ onUpdate: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("tab", { name: "Chat" }));
    expect(screen.getByLabelText("Giữ chat sảnh (ngày)")).toHaveValue("30");
    expect(screen.getByLabelText("Giữ chat trong ván (ngày)")).toHaveValue("180");
    fireEvent.change(screen.getByLabelText(/Từ cấm/), { target: { value: " xấu \n\nxấu\ntệ" } });
    fireEvent.change(screen.getByLabelText("Giữ chat sảnh (ngày)"), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận lưu" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(valueOf(calls[0]!, "chat_banned_words")).toEqual(["xấu", "tệ"]);
    expect(valueOf(calls[0]!, "chat_global_retention_days")).toBe(14);
    expect(valueOf(calls[0]!, "chat_game_retention_days")).toBe(180);
  });

  it("blocks save for retention below 1", async () => {
    renderAdmin("/admin/settings", setup());
    fireEvent.click(await screen.findByRole("tab", { name: "Chat" }));
    fireEvent.change(screen.getByLabelText("Giữ chat sảnh (ngày)"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
  });
});
