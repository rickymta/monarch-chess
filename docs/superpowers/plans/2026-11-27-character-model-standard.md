# Kế hoạch: chuẩn hoá mô hình nhân vật & NPC

Spec: `docs/superpowers/specs/2026-11-27-character-model-standard.md`. Branch `feature/quandh/model_3d_standard` (tách từ develop @ a596e5f).

Phân vai: Haiku khảo sát; Sonnet viết runtime, validator, công cụ đo; Opus (phiên này) viết spec, dựng thuật toán trang phục, soát hình; Opus subagent review code + review ảnh.

## Giai đoạn A — làm ngay (không phụ thuộc nhánh podium)

1. **Nguồn**: `T/src/fetch.ts` tải UBC Standard + UAL1 Standard (CC0) vào `T/.cache/`, kiểm SHA-256. `W/public/models/CREDITS.md`.
2. **Hợp đồng**: `W/src/lobby/models/model-spec.ts` (bone, mesh, material slot, clip, vùng, budget, URL).
3. **Pipeline build** `T/src/build/*`:
   - `source.ts` đọc gltf nguồn, gộp tóc vào khung, đổi tên, bỏ attribute thừa, scale 0,97.
   - `textures.ts` da trung tính, tóc trung tính, vải sinh thủ tục (albedo/normal/roughness), resize + WebP.
   - `regions.ts` gán `_REGION` theo trọng số bone + vị trí dọc bone.
   - `garments.ts` shell + gấu + làm mượt; `parts.ts` váy, vạt áo, áo choàng, vương miện, thắt lưng, cổ áo, nẹp.
   - `outfits.ts` mô tả 4 bộ × 2 thân bằng dữ liệu (vùng, độ dày, slot, phần rời).
   - `anims.ts` lọc/đổi tên clip, bỏ track thừa, key `wave`/`cheer`.
   - `lod.ts` LOD1; `write.ts` nén + manifest.
4. **Validator** `T/src/validate.ts` + `validate.test.ts` (chạy trong `pnpm -r test`).
5. **Runtime** `W/src/lobby/models/{model-loader,character-model,clip-adapt,body-regions,tint}.ts` + test (mock loader). `world.ts` đổi import, tone mapping.
6. **Viewer + chụp ảnh** `T/viewer/`, `T/src/shoot.ts`.
7. **Đo hiệu năng** `T/src/perf.ts`; đo develop (trước) và branch (sau).
8. Review Opus (code + ảnh), sửa, `pnpm -r test && pnpm -r typecheck && pnpm lint`, commit.

## Giai đoạn B — sau khi nhánh `lobby_podium_npc` vào develop

9. `git merge develop`; `npc.ts`, `podium.ts`, `scenes/interior.ts` dùng `createCharacter` mới (cùng API).
10. Mỗi NPC: preset (thân, tóc, bộ đồ, màu) + phụ kiện mô hình hoá (kẹp hồ sơ, còi, micro tai nghe, thước dây, tạp dề) gắn vào bone qua `parts()`; clip `idle` mặc định, `talk` khi hội thoại, `wave` khi chào, `interact` cho bán hàng/thợ may.
11. Figure bục: `cheer` thay pose procedural; top 1 `dance` thỉnh thoảng.
12. Chụp lại ảnh NPC, đo lại, test, commit.

## Việc của chủ dự án (tuỳ chọn)

- Muốn NPC có gương mặt/trang phục riêng: tạo bằng Tripo3D/Meshy theo `2026-11-27-character-models-ai-prompts.md`, rồi `pnpm --filter @monarch/model-tools import`.
- Muốn bộ đồ phong phú hơn: mua gói Source / Modular Outfits của Quaternius (CC0) — pipeline nhận được vì cùng khung xương.
