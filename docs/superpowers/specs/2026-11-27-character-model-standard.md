# Chuẩn mô hình nhân vật & NPC cho sảnh 3D (art bible + tech spec)

Ngày: 2026-11-27. Phạm vi: `frontend/apps/web` (gọi tắt W/) và công cụ mới `frontend/tools/models` (gọi tắt T/).
Branch: `feature/quandh/model_3d_standard`. Không sửa `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, migration cũ, code cũ.

## 1. Hiện trạng (khảo sát 2026-11-27, develop @ a596e5f)

- `W/src/lobby/hall/character.ts`: người dựng từ khối three.js (trụ, cầu, hộp), flat shading, ~1,75 đơn vị. Hoạt ảnh tính tay trong `update(dt, speed)` (vung tay chân theo sin, nhún, thở). `setLook` dựng lại khối khi đổi thân/bộ đồ, đổi màu tại chỗ. Mỗi nhân vật ~40–60 mesh, mỗi mesh một draw call.
- Nơi gọi: chỉ `hall/world.ts` (`createCharacter(opts.look)`, mỗi khung hình `faceToward` + `update`).
- Ngoại hình `W/src/lobby/avatar.ts`: `AvatarLook { body: "nam"|"nu"; outfit: "thuong-phuc"|"the-thao"|"le-phuc"|"hoang-gia"; colors: { top, bottom, hair, skin } }`. Lưu localStorage `monarch.lobbyAvatar.<userId>`. Phòng thay đồ (`panels/wardrobe-panel.tsx`) sửa thân, bộ đồ, 4 hàng màu; xem trước là SVG 2D.
- Renderer sảnh: chưa đặt `toneMapping`. Chế độ `low` (mobile hoặc ≤4 nhân CPU): không bóng, pixel ratio ≤1,5.
- Nhánh song song `feature/quandh/lobby_podium_npc` (chưa merge): thêm `CharacterPose { headYaw, wave, cheer }`, `CharacterParts { rig, upper, head, armL, armR }`, `update(dt, speed, pose?)`, `parts()`. `npc.ts` dựng 5 NPC (`le-tan`, `trong-tai`, `binh-luan`, `ban-hang`, `tho-may`) bằng `createCharacter(ROLE_LOOK)` + phụ kiện gắn vào `parts()`. `podium.ts` dựng 3 figure top 3, `cheer` 6–8 s một lần. Server lưu ngoại hình: proto `AvatarAppearance { body, outfit, top_color, bottom_color, hair_color, skin_color }`, migration `00010_avatar_appearance.sql` (cột jsonb). **Schema này giữ nguyên** — chuẩn mới không đổi dữ liệu ngoại hình.

## 2. Phong cách (art bible)

- **Stylized semi-realistic, tỉ lệ "hero"** (khoảng 7,5–8 đầu), hình khối rõ, texture vẽ tay kiểu painterly với normal map chi tiết cơ, PBR metallic-roughness. Cùng họ với Quaternius Universal Base Characters (nguồn thân người, CC0). Không chibi, không photoreal.
- Chiều cao trong game: nam 1,76 đv, nữ 1,71 đv (1 đv = 1 m). Chân ở y = 0, mặt nhìn +Z, gốc tại giữa hai bàn chân.
- Trang phục: vải dày, đường may lớn, viền/cổ/gấu áo có độ dày thật (không "giấy"). Không lộ múi cơ qua áo (lớp áo được làm mượt).
- Bảng màu Monarch: nền đêm xanh ngọc `#0a1213`; kim loại vàng `#e0b44c` (metalness 1, roughness 0,35); kem `#f1ede4`; đỏ rượu `#6a2c3e`; xanh ngọc `#3d7a6c`; xanh than `#1f2a3a`. Màu người chơi chọn lấy từ palette sẵn có trong `avatar.ts`.
- Bộ đồ (giữ ý nghĩa cũ):
  - `thuong-phuc`: nam áo dài tay + quần dài + giày vải; nữ áo dài tay + váy ngang gối + giày bệt.
  - `the-thao`: áo cộc tay có sọc ngực màu kem + quần short + giày thể thao.
  - `le-phuc`: áo khoác dài tới gối có nẹp vàng giữa, cổ đứng màu kem, quần dài, giày da.
  - `hoang-gia`: áo chẽn + thắt lưng vàng + quần + ủng + áo choàng (màu áo tối 25%) + vương miện vàng.
- Tóc: nam `SimpleParted`, nữ `Long` (mặc định). NPC được dùng thêm `Buzzed`, `BuzzedFemale`, `Buns`, `Beard`.

## 3. Định dạng & quy ước file

- glTF 2.0 nhị phân `.glb`, PBR metallic-roughness. Texture WebP (`EXT_texture_webp`), hình học nén **meshopt** (`EXT_meshopt_compression`) + lượng tử hoá (`KHR_mesh_quantization`).
  - Chọn meshopt thay Draco: decoder JS đã có trong three (`three/examples/jsm/libs/meshopt_decoder.module.js`, không cần host wasm), nén được cả animation và skin.
  - Không dùng KTX2/Basis ở vòng này: cần host `basis_transcoder.wasm` và encoder `toktx` ngoài npm; texture ≤1024 nên WebP đủ nhẹ khi tải. Ghi lại làm việc sau nếu đo thấy VRAM mobile là nút thắt.
- Thư mục: `W/public/models/characters/` → phục vụ tại `/models/characters/`.
  - `char-nam.glb`, `char-nu.glb` (LOD0), `char-nam.lod1.glb`, `char-nu.lod1.glb` (LOD1).
  - `anims.glb` (chỉ skeleton + clip, không mesh).
  - `manifest.json` (sinh tự động: số tam giác, dung lượng, texture, clip, hash).
- Tên trong file nhân vật (hợp đồng giữa pipeline và runtime, khai báo ở `W/src/lobby/models/model-spec.ts`):
  - Skeleton: 65 bone tên kiểu UE (`root`, `pelvis`, `spine_01..03`, `neck_01`, `Head`, `clavicle_l/r`, `upperarm_l/r`, `lowerarm_l/r`, `hand_l/r`, ngón tay, `thigh_l/r`, `calf_l/r`, `foot_l/r`, `ball_l/r`).
  - Mesh: `Body`, `Eyes`, `Brows`, `Hair_<Style>`, `Outfit_<outfitId>_<part>` (ví dụ `Outfit_le-phuc_coat`).
  - Material theo **slot** (quyết định màu tuỳ biến): `M_Skin`, `M_Eyes`, `M_Hair`, `M_Top`, `M_Bottom`, `M_Cape`, `M_Trim` (kem), `M_Gold`, `M_Shoe`, `M_Sole`.
  - Node outfit có `extras.hideRegions: number[]` = vùng thân bị che (xem §7).
  - Body có thuộc tính đỉnh `_REGION` (số nguyên vùng).

## 4. Budget

| Hạng mục                                                        | LOD0 (desktop) | LOD1 (mobile, NPC xa) |
| --------------------------------------------------------------- | -------------- | --------------------- |
| Tam giác hiển thị / nhân vật (thân + mắt + mày + tóc + 1 bộ đồ) | ≤ 26 000       | ≤ 10 000              |
| Tam giác cả file (mọi bộ đồ + tóc)                              | ≤ 70 000       | ≤ 28 000              |
| Texture lớn nhất                                                | 1024²          | 512²                  |
| Số texture / file                                               | ≤ 10           | ≤ 10                  |
| Material hiển thị / nhân vật (= draw call, không tính bóng)     | ≤ 9            | ≤ 9                   |
| Bone / ảnh hưởng mỗi đỉnh                                       | 65 / 4         | 65 / 4                |
| Dung lượng file                                                 | ≤ 2,2 MB       | ≤ 0,9 MB              |
| `anims.glb`                                                     | ≤ 700 KB       | (dùng chung)          |

Tổng sảnh (1 người chơi + 5 NPC + 3 figure bục): desktop ≤ 80 draw call cho nhân vật, mobile ≤ 80 và không bóng. Validator (§9) kiểm mọi số trên.

## 5. Skeleton & tương thích retarget

- Khung chuẩn = khung "Universal" của Quaternius, tên bone kiểu UE5 Mannequin. Đây là quy ước phổ biến nhất sau Mixamo, có bảng ánh xạ 1-1 sang Mixamo (`mixamorig:Hips` ↔ `pelvis`, `Spine` ↔ `spine_01`, `Spine1` ↔ `spine_02`, `Spine2` ↔ `spine_03`, `Neck` ↔ `neck_01`, `Head` ↔ `Head`, `LeftShoulder` ↔ `clavicle_l`, `LeftArm` ↔ `upperarm_l`, `LeftForeArm` ↔ `lowerarm_l`, `LeftHand` ↔ `hand_l`, `LeftUpLeg` ↔ `thigh_l`, `LeftLeg` ↔ `calf_l`, `LeftFoot` ↔ `foot_l`, `LeftToeBase` ↔ `ball_l`, …). Bảng đầy đủ ở `T/src/bone-map.ts`.
- Bone bắt buộc (validator): 22 bone thân chính (không tính ngón tay). Ngón tay tuỳ chọn.
- Rest pose: T-pose. Clip được viết cho khung này; mô hình nhập ngoài (Tripo/Meshy) được đổi tên bone rồi **retarget clip theo rest pose** khi build (§10).
- Runtime chuyển clip sang từng rig: track `pelvis.position` được đổi thành độ lệch so với rest pose của mannequin rồi cộng vào rest pose của rig đích (nam/nữ khác chiều cao chân). Bỏ mọi track `scale` và track `position` của bone khác `pelvis`.

## 6. Hoạt ảnh

| Clip       | Nguồn                                                             | Lặp     | Dùng cho                     |
| ---------- | ----------------------------------------------------------------- | ------- | ---------------------------- |
| `idle`     | UAL1 `Idle_Loop`                                                  | ✓       | mọi nhân vật                 |
| `walk`     | UAL1 `Walk_Loop` (0,98 m/s)                                       | ✓       | người chơi đi chậm           |
| `run`      | UAL1 `Jog_Fwd_Loop` (5,4 m/s)                                     | ✓       | người chơi (tốc độ sảnh 4,2) |
| `talk`     | UAL1 `Idle_Talking_Loop`                                          | ✓       | NPC khi hội thoại / được hỏi |
| `wave`     | tự key trên nền `idle` (tay phải giơ cao, cổ tay lắc 3 Hz), 2,2 s | một lần | NPC chào, người chơi         |
| `cheer`    | tự key (hai tay giơ, nhún) 1,6 s                                  | ✓       | figure bục top 3             |
| `dance`    | UAL1 `Dance_Loop`                                                 | ✓       | top 1 ăn mừng                |
| `interact` | UAL1 `Interact`                                                   | một lần | người bán hàng, thợ may      |
| `sit_talk` | UAL1 `Sitting_Talking_Loop`                                       | ✓       | bình luận viên ngồi bàn      |

- Đổi clip mượt: `AnimationMixer` + `crossFadeTo` 0,25 s; locomotion trộn idle/walk/run theo tốc độ (trọng số liên tục, `timeScale` = tốc độ / tốc độ gốc của clip để chân không trượt).
- `headYaw` (NPC nhìn người chơi) là lớp procedural cộng sau mixer lên `neck_01` (40%) và `Head` (60%), giới hạn ±65°.
- `wave`/`cheer` cũng nhận trọng số liên tục (0..1) như API cũ để code NPC/bục của nhánh kia chạy không đổi.
- Tần số cập nhật: nhân vật ngoài khung nhìn hoặc xa > 25 đv cập nhật 1/3 khung hình; chế độ `low` mixer chạy 30 Hz.

## 7. Tuỳ biến màu & thay trang phục

- **Màu**: mỗi instance có material riêng theo slot (clone khi tạo), `color` = màu chọn × hệ số bù. Texture gốc được pipeline chuẩn hoá thành "trung tính":
  - Da: lấy albedo da sáng, chia cho màu da trung bình → texture gần trắng giữ đủ chi tiết (má hồng, môi, nếp cơ). `M_Skin.color = skin × 1,25` (hằng `SKIN_GAIN`).
  - Tóc/mày: texture tóc đã gần xám, chuẩn hoá về độ sáng trung bình 0,8. `M_Hair.color = hair × HAIR_GAIN`.
  - Vải: texture vải xám dùng chung (dệt chéo + gân + nhiễu sợi, tile 512², kèm normal + roughness). `M_Top.color = top`, `M_Bottom.color = bottom`, `M_Cape.color = top × 0,75`.
  - Không cần texture riêng cho từng màu: 4 màu tự do × 4 bộ đồ × 2 thân dùng cùng 1 file/giới tính.
- **Trang phục**: mesh riêng, skin vào **cùng skeleton** (cùng file với thân, ẩn/hiện theo `outfit`).
  - Phần bám thân (áo, quần, giày) được dựng bằng "shell": chọn tam giác thân theo vùng → đẩy ra theo pháp tuyến 0,8–2 cm → làm mượt Taubin (xoá múi cơ, ngón chân) → thêm gấu/viền dày ở mép → giữ nguyên trọng số skin. Biến dạng khớp hoàn toàn với thân.
  - Phần rời (váy, vạt áo khoác, áo choàng, vương miện, thắt lưng, cổ áo, nẹp) dựng tham số, trọng số skin nội suy từ bone gần.
  - Thân dưới lớp áo được ẩn theo vùng: runtime lọc index buffer của `Body` theo `_REGION` và `hideRegions` của bộ đồ đang mặc → không xuyên da ở khuỷu/gối, giảm tam giác vẽ.
  - Vùng (`_REGION`): 0 đầu-cổ trên, 1 cổ dưới, 2 ngực-lưng, 3 bụng-eo, 4 hông, 5 vai-cánh tay trên nửa trên, 6 cánh tay trên nửa dưới, 7 cẳng tay, 8 bàn tay, 9 đùi trên, 10 đùi dưới, 11 cẳng chân, 12 bàn chân.

## 8. Runtime (W/src/lobby/models/)

- `model-spec.ts`: hằng số hợp đồng (tên bone/mesh/material/clip, vùng, budget, URL). Validator T/ import file này.
- `model-loader.ts`: `GLTFLoader` + `MeshoptDecoder`, cache `Promise<GLTF>` theo URL (một lần tải cho mọi instance), `cloneSkinned` (SkeletonUtils.clone), giải phóng khi không còn instance (đếm tham chiếu).
- `character-model.ts`: `createCharacter(look, opts?)` trả `Character` **cùng giao diện** với `hall/character.ts` + nhánh podium (`root`, `setLook`, `update(dt, speed, pose?)`, `parts()`, `faceToward`, `dispose`) và thêm `ready: Promise<void>`, `play(clip)`.
  - Trả về ngay (đồng bộ); mô hình tải xong mới gắn vào `root`. Trong lúc tải chỉ có bóng tròn. Lỗi tải → dùng nhân vật khối cũ làm phương án dự phòng (không trắng cảnh).
  - `parts()` trả các `Group` neo gắn vào bone (`spine_03`, `Head`, `upperarm_l/r`) có hướng giống quy ước cũ để phụ kiện của nhánh podium gắn được ngay.
  - LOD: `quality: "low"` → LOD1 cho mọi nhân vật; `high` → LOD0 cho người chơi + figure bục, NPC dùng LOD0 khi gần (< 12 đv) và LOD1 khi xa (chỉ tải LOD0 khi cần).
  - `castShadow` chỉ bật ở `high`; `frustumCulled` dùng bounding sphere tính lại sau khi skin (tránh bị cắt nhầm khi giơ tay).
- `world.ts` đổi đúng một import sang module mới; renderer bật `ACESFilmicToneMapping` + `SRGBColorSpace` (đã kiểm không làm hỏng màu sảnh — exposure chỉnh lại cho tương đương).

## 9. Pipeline & kiểm tra (T/)

- `pnpm --filter @monarch/model-tools fetch`: tải gói CC0 miễn phí (Quaternius UBC Standard, UAL1 Standard) từ itch.io vào `T/.cache/` (gitignore), kiểm SHA-256.
- `pnpm --filter @monarch/model-tools build`: dựng toàn bộ file trong `W/public/models/characters/`:
  1. đọc nguồn, đổi tên mesh/material theo chuẩn, bỏ UV/màu đỉnh thừa, scale về chiều cao chuẩn;
  2. chuẩn hoá texture (da, tóc), sinh texture vải, resize 1024/512, WebP;
  3. dựng trang phục (§7), gán `_REGION`;
  4. LOD1 bằng meshopt simplifier (giữ biên UV, khoá trọng số skin);
  5. clip: lọc, đổi tên, bỏ track thừa, resample, key `wave`/`cheer`;
  6. `prune`, `dedup`, `weld`, `quantize`, `meshopt`; ghi `manifest.json`.
- `pnpm --filter @monarch/model-tools import <file.glb> --id <npc-id>`: nhận mô hình ngoài (Tripo3D/Meshy/khác) → đổi tên bone theo bảng, xoay +Z, scale chiều cao, retarget clip, nén, kiểm budget.
- `validate` (chạy trong `pnpm -r test`, tức "CI" của frontend): với mọi `.glb` trong `W/public/models/**`: đọc bằng gltf-transform, kiểm budget §4, extension bắt buộc, tên bone bắt buộc, tên mesh/material hợp lệ, clip bắt buộc, `manifest.json` khớp file (hash). Vượt chuẩn → test đỏ.
- `viewer/`: trang xem mô hình (vite) để soát bằng mắt; `shoot.ts` chụp ảnh tự động bằng Chrome headless.

## 10. Quy trình sản xuất (đã chọn: (c) kết hợp, ưu tiên (a))

| Hướng                                                         | Ưu                                                                                                                            | Nhược                                                                                                                       |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| (a) CC0 đã rig (Quaternius UBC + UAL) + chuẩn hoá bằng script | Chất lượng người làm, rig + clip chuẩn sẵn, miễn phí, tái tạo được bằng script                                                | Bản miễn phí chỉ có 2 thân + 5 tóc, **không có quần áo** → phải tự dựng trang phục                                          |
| (b) AI (Tripo3D/Meshy)                                        | Tạo nhanh nhân vật độc nhất (NPC có cá tính)                                                                                  | Cần tài khoản/trả phí (chủ dự án tự làm); topology và UV không đều, rig tự động hay lỗi vai/ngón; mỗi mô hình phải soát tay |
| (c) Kết hợp                                                   | Thân + rig + clip từ (a); trang phục tự dựng bằng script; NPC đặc biệt có thể thay bằng (b) qua `import` mà không đổi runtime | Hai nguồn phải cùng art bible                                                                                               |

Chọn (c): làm ngay bằng (a) + trang phục do pipeline dựng; chuẩn bị sẵn bộ prompt và lệnh `import` để chủ dự án tạo NPC bằng Tripo3D/Meshy khi muốn (`docs/superpowers/plans/2026-11-27-character-models-ai-prompts.md`). Nguồn và giấy phép ghi ở `W/public/models/CREDITS.md`.

Không dùng mô hình có bản quyền hay nhân vật game khác. Mixamo/Xbot/Soldier của ví dụ three.js **không** dùng (giấy phép không rõ).

## 11. Đo hiệu năng

- `T/src/perf.ts`: Chrome headless (CDP) mở sảnh trên dev server, tiêm bộ đếm draw call qua `WebGL2RenderingContext.prototype.draw*` trước khi trang chạy, đo: thời gian từ điều hướng tới khung hình đầu có nhân vật, FPS trung bình 10 s đứng yên + 10 s đi bộ, draw call/khung, tam giác/khung, byte tải `/models/`. Hai cấu hình: desktop 1440×900 DPR 1, mobile giả lập 390×844 DPR 3 + CPU throttle 4×.
- So sánh trước (develop) / sau (branch) ghi trong báo cáo cuối.
