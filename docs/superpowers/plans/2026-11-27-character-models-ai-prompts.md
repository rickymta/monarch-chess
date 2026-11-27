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

1. Lưu GLB tải về ngoài repo, ví dụ `~/Downloads/le-tan.glb`. Cần đã build `anims.glb` (`node src/build/index.ts`). File không được nén Draco (xuất lại không Draco nếu bị báo lỗi).
2. Chạy:
   ```bash
   cd frontend/tools/models
   node src/import/index.ts ~/Downloads/le-tan.glb --id npc-le-tan --body nu            # --height 1.71 mặc định theo --body (nam 1.76, nu 1.71)
   ```
   Tuỳ chọn: `--height <m>`, `--out <thư mục>`, `--anims <anims.glb>`. Lệnh làm lần lượt:
   - Đọc skin duy nhất của file, đổi tên bone sang chuẩn UE (`src/import/bone-map.ts`): bảng từ điển Mixamo (có/không tiền tố `mixamorig:`, `mixamorig1:`) và cách đặt tên của Meshy (`Spine01`, `Spine02`, `neck`); nếu vẫn thiếu thì đoán theo từ khoá trong tên + L/R trong tên (hoặc dấu của x) + quan hệ cha-con (chuỗi tay đi ngược từ bàn tay, chân từ bàn chân, cột sống là đường từ hông tới cổ). Thiếu bone bắt buộc thì dừng và liệt kê tên bone thiếu cùng danh sách bone của file. Tự thêm bone `root` nếu file không có.
   - Chuẩn hoá: dựng thẳng (nếu Z-up), xoay quanh Y để mặt nhìn +Z (hướng từ mũi bàn chân so với cổ chân; nếu tên L/R trái với hình học thì đổi nhãn `_l`/`_r` theo hình học: trái = +X), scale đúng chiều cao theo bound của mesh ở bind pose, chân chạm y = 0, giữa hai bàn chân ở x = z = 0. Gộp mọi mesh thành một node `Npc` (mỗi material một primitive), đổi tên material thành `M_Npc` (hoặc `M_Npc_<n>` nếu nhiều material, runtime không cần sửa), bỏ thuộc tính thừa (tangent, UV2, màu đỉnh), tối đa 4 ảnh hưởng/đỉnh, bỏ bone không dùng (tối đa 65 bone).
   - Texture về lũy thừa 2, WebP 1024 (LOD0) / 512 (LOD1); LOD1 rút gọn tam giác (≤ 12 500; LOD0 chỉ rút gọn khi > 28 000); nén meshopt.
   - Bake 10 clip chuẩn từ `anims.glb` lên skeleton đã nhập, retarget theo rest pose trong không gian thế giới (`src/import/retarget.ts`), nhúng vào cả hai file (runtime dùng thẳng clip nhúng, không retarget lại). Cần cả hai rig ở T-pose; nếu phát hiện A-pose (tay lệch > 15° so với rig chuẩn) lệnh in cảnh báo.
   - Kiểm bằng `validateNpcDocument` (bone bắt buộc, một mesh `Npc`, đủ clip, budget LOD) rồi mới ghi `apps/web/public/models/characters/npc-le-tan.glb` + `.lod1.glb` và cập nhật `manifest.json` (giữ entry cũ). Lỗi validate thì không ghi gì.
3. Xem thử: dev server web, mở `/model-viewer.html?model=npc-le-tan&clip=talk` (thêm `lod=1`, `view=front|back|side`).
4. Bật cho NPC: thêm `model: "npc-le-tan"` vào preset của vai đó (sau khi nhánh NPC đã merge, preset nằm ở `src/lobby/models/npc-presets.ts`).
5. Ghi nguồn (dịch vụ, ngày tạo, điều khoản thương mại của gói tài khoản) vào `apps/web/public/models/CREDITS.md`. Kiểm tra điều khoản của gói đang dùng có cho phép dùng thương mại không (gói miễn phí của một số dịch vụ yêu cầu ghi công hoặc không cho thương mại).

Giới hạn đã biết: chưa thử với file Tripo/Meshy thật (chỉ thử bằng GLB giả lập từ Mixamo-naming); cần bone ngón chân (`ToeBase`/`Toes`) và 3 bone cột sống; không hỗ trợ Draco, nhiều skin, hay mesh không skin.

## 4. Soát chất lượng trước khi commit

- Vai/khuỷu/gối không méo khi chạy `walk`, `talk`, `wave` trong viewer.
- Ngón tay không dính nhau; tóc không xuyên vai khi quay đầu.
- Mặt nhìn đúng hướng +Z; chân chạm đất.
- `pnpm --filter @monarch/model-tools test` xanh.
