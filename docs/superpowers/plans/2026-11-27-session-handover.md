# Bàn giao toàn bộ phiên làm việc ngày 2026-11-27

> Chủ dự án yêu cầu dừng mọi việc để chuyển sang máy khác. File này tổng hợp trạng thái của phiên điều phối và mọi session con, để một phiên mới đọc xong là làm tiếp được.

## 1. Trạng thái `develop`

- **HEAD local:** `develop` @ `2fe7071` + commit chứa file này. Đi trước `origin/develop` 66 commit.
- **Đã merge trong ngày** (theo thứ tự):

| Commit merge | Nội dung | Tài liệu |
|---|---|---|
| `682ab4e` | Giai đoạn 2: lõi ván đấu, Elo, kinh tế, level/XP, rank theo mùa, đồ thưởng | `2026-11-27-phase-2-game-core.md`, `2026-11-27-phase-2-followups.md`, spec `2026-11-27-progression-design.md` |
| `a7123fd` | Giai đoạn 3: ghép trận, bảng xếp hạng có cache, xem ván live, báo cáo người chơi, chế độ bảo trì | `2026-11-27-phase-3-matchmaking-community.md`, `2026-11-27-phase-3-handover.md`, `2026-11-27-phase-3-followups.md` |
| `8e5a8eb` | App người chơi `frontend/apps/web` (11 task), làm sớm hơn thứ tự gốc của roadmap | `2026-11-27-web-player-app.md`, `2026-11-27-web-player-app-handover.md`, spec `2026-11-27-web-player-app-design.md` |
| `2fe7071` | Phòng ván: chọn mẫu bàn/quân (lưu theo người chơi, chỉ đổi hiển thị phía mình, không gọi `SetLoadout`), xoay 3D bằng chuột phải, toàn màn hình. Codex làm dở, Claude hoàn thiện | commit trên nhánh `feature/quandh/room_display` |

- **Kiểm tra trên `develop`:**
  - sau merge giai đoạn 3 và app web: `make test` qua (Go 27 package; web 189, admin 1, api 3); `pnpm -r typecheck` và build web qua;
  - sau merge phòng ván: typecheck web sạch, web 231 test qua.
- **Stack Docker dev `monarch-dev`:** chạy từ checkout gốc, build từ develop @ `8e5a8eb`, chưa build lại sau merge phòng ván. Migration ở 00006, đã seed. `make smoke` qua 3/3 (`TestAdminRole` skip như trước).
  - Cổng: web :5173, admin :5174, API :8080, Mailpit :8025.
  - Trong DB dev có tài khoản test `roomdisp-a/b-1357@example.test` (dùng để thử phòng ván) và một ván test còn dở.

## 2. Nhánh đang dở (chưa merge, chưa push)

### 2.1 Giai đoạn 4: Admin — `feature/quandh/admin_console` @ `a5507da`

- **Worktree cũ:** `.claude/worktrees/admin-console-b4275f`, chỉ có ở máy cũ.
- **Tài liệu:**
  - kế hoạch `docs/superpowers/plans/2026-11-27-phase-4-admin.md` (18 task, chủ dự án đã duyệt theo mọi đề xuất);
  - bàn giao `docs/superpowers/plans/2026-11-27-phase-4-handover.md`, kèm bản chép ledger.
  Cả hai file chỉ có **trên nhánh này**.
- **Tiến độ:**
  - Task 1–4 xong và qua review: proto Admin*, audit log và phân quyền (migration 00007), tìm và xem người dùng, khoá/mở khoá/điểm/Elo/vai trò;
  - Task 5 (`AdminGameService`) đã commit WIP `f9b6a2f`: test qua nhưng **chưa review**;
  - Task 6–18 chưa làm. Task 6 là `AnnulGame` ghi outbox annul.
- **Bước tiếp:** làm theo mục "Task đang dở" và "Việc tiếp theo" trong file bàn giao của nhánh.

### 2.2 Web nối API giai đoạn 3 — `feature/quandh/web_community` @ `fc8f41b`

- **Worktree cũ:** `.claude/worktrees/web-community-b4597c`, chỉ có ở máy cũ.
- **Tài liệu:**
  - kế hoạch `docs/superpowers/plans/2026-11-27-web-community.md` (11 task, đã duyệt theo mặc định);
  - bàn giao `docs/superpowers/plans/2026-11-27-web-community-handover.md`, kèm bản chép ledger.
  Cả hai file chỉ có **trên nhánh này**.
- **Tiến độ:**
  - Task 1–5 xong và qua review: `Game.outcome`, Elo trong hồ sơ công khai, socket khách, banner bảo trì, ghép trận;
  - Task 6 (bảng xếp hạng) đã commit WIP `455c31d`. **Test bảng xếp hạng đang đỏ có chủ đích** (bước RED);
  - Task 7–11 chưa làm.
- **Bước tiếp:** bắt đầu lại từ Task 6 với BASE `455c31d`, theo file bàn giao của nhánh.

### 2.3 Lưu ý khi merge hai nhánh trên vào `develop`

- Cả hai cùng sửa proto và file sinh ra (`common.proto`/`game.proto` ở web_community, admin protos ở admin_console). Nếu xung đột ở `backend-go/gen/**` hoặc `frontend/packages/api/src/gen/**`, chạy lại `make gen` thay vì sửa tay.
- Hai nhánh tách từ `8e5a8eb`, chưa có commit phòng ván (`2fe7071`). Web_community có thể xung đột nhẹ ở `game-page.tsx`/`board-view.tsx`; ghi chú merge của phòng ván giữ khối `<BoardView>` nguyên như develop.
- Sau mỗi lần merge chạy `make test` và `pnpm -r typecheck`. Giai đoạn 4 thêm migration 00007, nên phải chạy `make seed` (gồm migrate) trên stack dev.

## 3. Worktree Codex

- `.Codex/worktrees/room-display` (`feature/quandh/room_display` @ `7abe468`): **đã merge** vào develop. Worktree vẫn để nguyên vì là của Codex, chủ dự án tự dọn.
- `.Codex/worktrees/room-orbit` (`feature/quandh/room_orbit` @ `b7e8480`): commit duy nhất đã nằm trong room_display, không cần merge.
- Các worktree `.Codex` khác: không đụng.

## 4. Ràng buộc cứng (áp cho mọi phiên)

- **Không bao giờ push remote `openai`**: push `openai/main` sẽ deploy đè site cũ, chỉ được làm ở bước chuyển đổi cuối của giai đoạn 6. Hỏi chủ dự án trước khi push `origin`. Chủ dự án tự merge `main`.
- **Không sửa file của chủ dự án:**
  - `assets/**` (chỉ đọc), `backend-go/db/assetseed/**`, `scripts/**`, `00002_asset_catalog.sql`, target `seed` trong Makefile;
  - code cũ: `backend/`, `dist/`, `drizzle/`, `package.json` ở gốc, `.openai/`.
- **Việc mới:**
  - làm trong worktree mới tách từ `develop` đã cập nhật, branch `feature/quandh/<ten_viec>`;
  - xong thì phiên gốc merge vào `develop`, chạy test, dọn worktree và branch, archive session con.
- **Subagent:** Opus viết tài liệu và review, Sonnet viết code, Haiku điều tra. Thực thi bằng `superpowers:subagent-driven-development`.
- **Commit** kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Smoke và chơi thử** cho nhánh chưa merge chạy trên compose project riêng (`docker compose -p <ten> …` với port khác), không `make dev`/`make dev-down` trên `monarch-dev`.
- **Bẫy đã biết:**
  - `make smoke` đụng giới hạn đăng ký 5 lần mỗi giờ theo IP; muốn chạy lại sớm thì xoá khoá `rl:*` trong Redis;
  - `TestSlowConsumerDoesNotBlockOthers` là test flaky đã biết.
- `.superpowers/sdd/` bị git-ignore: ledger sống ở đó, khi bàn giao phải chép vào `docs/`.

## 5. Việc tiếp theo (đề xuất)

1. **Trên máy mới:**
   - `git fetch origin`;
   - lấy `develop`, `feature/quandh/admin_console`, `feature/quandh/web_community` (các nhánh này phải được push từ máy cũ trước, xem mục 6);
   - `cd frontend && pnpm install`, rồi `make dev` và `make seed` nếu cần stack dev.
2. **Hai session song song, mỗi session một worktree từ đúng nhánh của nó:**
   - (a) giai đoạn 4 làm tiếp từ Task 5 (review WIP);
   - (b) web_community làm tiếp từ Task 6.
3. **Khi mỗi nhánh xong:** merge vào `develop` (thứ tự gợi ý: web_community trước vì nhỏ hơn), chạy lại `make gen` nếu xung đột file sinh ra, `make test`, dọn worktree.
4. **Sau đó, theo roadmap:**
   - giai đoạn 5: hạ tầng production, Google OIDC, k6;
   - giai đoạn 6: `packages/chess-ui`, e2e Playwright, chuyển đổi.
   - Việc tồn đọng ghi trong các file `*-followups.md`.

## 6. Việc cần làm trước khi rời máy cũ

Push lên `origin` (chủ dự án quyết định) ba nhánh: `develop`, `feature/quandh/admin_console`, `feature/quandh/web_community`. Không push `openai`.
