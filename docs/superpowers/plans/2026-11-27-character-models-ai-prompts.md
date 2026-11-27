# Tạo NPC riêng bằng Tripo3D / Meshy (việc tuỳ chọn của chủ dự án)

Chuẩn: `docs/superpowers/specs/2026-11-27-character-model-standard.md`. NPC hiện dùng thân Quaternius + trang phục dựng bằng script, nên **không bắt buộc** làm bước này. Làm khi muốn NPC có gương mặt và trang phục riêng.

Claude không tạo tài khoản, không đăng nhập, không trả phí dịch vụ nào. Các bước dưới đây do chủ dự án tự làm.

## 1. Thiết lập chung khi tạo

- Chế độ: Text-to-3D (hoặc Image-to-3D nếu có ảnh concept), **có texture PBR**, độ chi tiết "high", sau đó **Remesh / Low-poly** về 12–18k tam giác (Tripo: "Smart Low Poly"; Meshy: "Remesh" target ~15k, quad hoặc triangle đều được).
- Tư thế: **T-pose**, tay ngang vai, chân hơi tách, nhìn thẳng. Không cầm đồ vật trong tay (đồ cầm tay làm riêng).
- Rig: dùng auto-rig của dịch vụ (Tripo "Rig" / Meshy "Auto-Rigging") với skeleton humanoid. Xuất **GLB** có skin. Không cần xuất animation (dùng clip của dự án).
- Texture: 2048 là đủ (pipeline tự giảm về 1024/512).
- Chiều cao không quan trọng (pipeline tự scale về 1,76 m nam / 1,71 m nữ).

## 2. Prompt mẫu (dán vào ô prompt; phần "Negative" nếu dịch vụ có)

Tiền tố chung (art bible Monarch):

> stylized semi-realistic game character, hero proportions, clean readable shapes, hand-painted PBR textures, soft painterly shading, full body, T-pose, arms straight out at shoulder height, neutral expression, plain background

Negative chung:

> photorealistic, chibi, anime, extra limbs, holding objects, weapons, logos, text, cape covering arms, long flowing robes touching the ground, hair covering face

| Vai (`NpcRole`) | Tên                | Prompt riêng                                                                                                                                                                                       |
| --------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `le-tan`        | Tiếp tân Mai       | young Vietnamese woman receptionist, neat black hair in a low bun, teal fitted blazer with gold buttons over a cream blouse, dark knee-length pencil skirt, black low heels, small gold name badge |
| `trong-tai`     | Trọng tài Hùng     | Vietnamese man in his 40s, short black hair, chess arbiter, crisp white shirt with black vest and thin black tie, dark grey trousers, black leather shoes, wristwatch                              |
| `binh-luan`     | Bình luận viên Nam | Vietnamese man in his 30s, styled brown hair, TV commentator, royal blue suit jacket over white shirt, dark trousers, small headset microphone on one ear, friendly smile                          |
| `ban-hang`      | Cô Lan bán hàng    | Vietnamese woman in her 30s, wavy brown shoulder-length hair, shop keeper, coral red polo shirt with a dark green apron, dark trousers, white sneakers                                             |
| `tho-may`       | Thợ may Tâm        | older Vietnamese man, silver hair and short silver beard, tailor, lavender shirt with rolled sleeves, brown waistcoat, measuring tape around the neck, brown trousers, round glasses               |

Ảnh concept (Image-to-3D): chụp/vẽ một ảnh toàn thân mặt trước T-pose nền trơn theo mô tả trên; tránh bóng đổ mạnh.

## 3. Nhận file vào dự án

1. Lưu GLB tải về ngoài repo, ví dụ `~/Downloads/le-tan.glb`.
2. Chạy:
   ```bash
   cd frontend/tools/models
   node src/import/index.ts ~/Downloads/le-tan.glb --id npc-le-tan --body nu
   ```
   Lệnh này: đổi tên bone theo bảng Mixamo/Meshy/Tripo → chuẩn UE (`src/import/bone-map.ts`), xoay cho mặt nhìn +Z, scale chiều cao, đổi tên material thành `M_Npc`, giảm texture 1024/512, tạo LOD1, nén meshopt, kiểm budget (validator), ghi `apps/web/public/models/characters/npc-le-tan.glb` + `.lod1.glb`, cập nhật `manifest.json`. Báo lỗi rõ nếu thiếu bone bắt buộc.
3. Xem thử: dev server web, mở `/model-viewer.html?npc=npc-le-tan&clip=talk`.
4. Bật cho NPC: thêm `model: "npc-le-tan"` vào preset của vai đó (sau khi nhánh NPC đã merge, preset nằm ở `src/lobby/models/npc-presets.ts`).
5. Ghi nguồn (dịch vụ, ngày tạo, điều khoản thương mại của gói tài khoản) vào `apps/web/public/models/CREDITS.md`. Kiểm tra điều khoản của gói đang dùng có cho phép dùng thương mại không (gói miễn phí của một số dịch vụ yêu cầu ghi công hoặc không cho thương mại).

## 4. Soát chất lượng trước khi commit

- Vai/khuỷu/gối không méo khi chạy `walk`, `talk`, `wave` trong viewer.
- Ngón tay không dính nhau; tóc không xuyên vai khi quay đầu.
- Mặt nhìn đúng hướng +Z; chân chạm đất.
- `pnpm --filter @monarch/model-tools test` xanh.
