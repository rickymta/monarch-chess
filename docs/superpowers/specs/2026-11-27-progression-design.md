# Monarch: level, rank theo mùa và đồ thưởng

- **Ngày:** 2026-11-27
- **Bổ sung cho:** `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`
- **Giai đoạn:** gộp vào giai đoạn 2 (lõi ván đấu), branch `feature/quandh/game_core`
- **Trạng thái:** chờ duyệt

## 1. Mục đích và lý do

Chủ dự án muốn người chơi có động lực chơi đều và có thứ để khoe. Sau mỗi ván:

- người chơi được cộng **kinh nghiệm (XP)** để lên **level**;
- **điểm rank** của thể thức vừa chơi thay đổi, có lên hoặc xuống hạng;
- đạt mốc level, hoặc đạt bậc rank cuối mùa, thì được **tặng bộ quân hoặc mặt bàn độc quyền**, không bán trong cửa hàng.

Cơ chế cần có ngay từ giai đoạn lõi ván đấu để mô hình sở hữu vật phẩm và luồng kết thúc ván được thiết kế đúng một lần.

## 2. Các quyết định chủ dự án đã chốt

1. **Rank dùng điểm rank riêng**, tách khỏi Elo. Chơi theo **mùa**, hết mùa thì **reset**, và có **thưởng cuối mùa**.
2. **Mỗi thể thức một bảng rank:** bullet, blitz, rapid. Chỉ **ván rated** mới tính điểm rank.
3. **Đồ thưởng là độc quyền:** không bán trong cửa hàng, chỉ có được khi đạt mốc level hoặc nhận thưởng mùa.
4. **Cách làm:** gộp vào giai đoạn 2, nhưng xử lý **bất đồng bộ**. Kết thúc ván chỉ ghi một sự kiện; một worker riêng đọc sự kiện để cộng XP, điểm rank và trao thưởng.
5. Các con số ở mục 5 do mình đề xuất, và chủ dự án không phản đối. Tất cả đều do admin chỉnh được.

## 3. Mục tiêu, ngoài phạm vi, điều cấm

### Mục tiêu
- Mọi ván online với người thật (casual và rated) cho XP. Ván rated cho thêm điểm rank ở thể thức tương ứng.
- Level và bậc rank hiện trong `GetMe` và hồ sơ công khai.
- Khi có thay đổi, người chơi nhận sự kiện qua WebSocket: XP nhận được, level mới, điểm rank thay đổi, bậc mới, đồ vừa được tặng.
- Mùa tự chuyển khi hết hạn: chốt thưởng, rồi mở mùa mới với rank đã lùi bậc.
- Mọi tham số (XP, điểm rank, mốc thưởng, vật phẩm thưởng) nằm trong bảng `settings`. Admin chỉnh được; giao diện admin làm ở giai đoạn 4.

### Ngoài phạm vi
- Nhiệm vụ hằng ngày, thành tựu, battle pass, mùa trả phí.
- Thưởng khác nhau theo từng thể thức: cả 3 thể thức dùng chung một bảng thưởng theo bậc.
- Phần thưởng ngoài bộ quân và mặt bàn (khung avatar, danh hiệu…).
- Bảng xếp hạng rank theo mùa. Bảng xếp hạng nói chung làm ở giai đoạn 3; giai đoạn này chỉ cần dữ liệu đủ để giai đoạn 3 truy vấn được.
- Giao diện người chơi (giai đoạn 6) và giao diện admin (giai đoạn 4).

### Điều cấm
- Cộng XP hoặc điểm rank hai lần cho cùng một ván, hoặc làm mất phần cộng khi worker hay Redis gặp sự cố.
- Trao trùng đồ thưởng, hoặc trao đồ cho người không đủ điều kiện.
- Làm chậm hay làm hỏng transaction kết thúc ván: lỗi ở phần tiến trình không được ảnh hưởng tới kết quả ván, Elo và điểm.
- Client tự tính XP, rank hay quyết định phần thưởng.
- Bán được đồ thưởng qua `ShopService.Buy`.

## 4. Các hướng đã cân nhắc

| Hướng | Mô tả | Được | Mất |
|---|---|---|---|
| A. Tính ngay trong transaction kết thúc ván | XP, rank, thưởng cập nhật cùng lúc với Elo và điểm | Dữ liệu luôn khớp tức thì; `GameEnded` mang luôn kết quả | Transaction kết thúc ván dài và nặng hơn; lỗi tiến trình có thể chặn việc kết thúc ván |
| **B. Bất đồng bộ qua outbox** *(chủ dự án chọn)* | Transaction kết thúc ván ghi thêm một dòng outbox; worker xử lý sau | Kết thúc ván gọn, lỗi tiến trình không ảnh hưởng ván; dễ thêm nhiệm vụ hay thành tựu sau này | Kết quả XP và rank đến chậm một nhịp (thường dưới 1–2 giây); cần thêm bảng outbox và worker |
| C. Tách thành giai đoạn riêng sau giai đoạn 2 | Làm xong giai đoạn 2 như kế hoạch cũ | Không đụng kế hoạch đang chạy | Phải sửa lại phần sở hữu vật phẩm và kết thúc ván lần nữa |

## 5. Thiết kế

### 5.1 Luồng xử lý

1. Transaction kết thúc ván (`finish`, Task 9 của kế hoạch giai đoạn 2) ghi thêm **một dòng** `progression_outbox(game_id, kind = 'finish')`, chỉ khi ván kết thúc với `status = finished`; ván bị huỷ thì không ghi. Ghi chung transaction nên không thể mất sự kiện.
2. **Worker tiến trình** chạy khoảng mỗi **1 giây**:
   - lấy các dòng chưa xử lý bằng `FOR UPDATE SKIP LOCKED`, tối đa 50 dòng;
   - xử lý từng dòng trong transaction riêng: tính XP, tính rank, trao thưởng mốc level, rồi đánh dấu `processed_at`;
   - sau khi commit, publish `ProgressionUpdated` lên `user:{id}` của từng người chơi;
   - nhiều instance chạy song song an toàn nhờ `SKIP LOCKED`.
3. **Idempotent:** mỗi phần cộng có khoá chống trùng (`(game_id, user_id)`), nên xử lý lại một dòng không cộng hai lần.
4. **Lỗi:** dòng lỗi được tăng `attempts`, ghi `last_error`, và thử lại sau (backoff theo số lần thử). Quá **10 lần** thì dừng thử và ghi log mức error để admin xem; giao diện xem lỗi ở giai đoạn 4.
5. **Worker chuyển mùa** chạy khoảng mỗi **1 phút** (mục 5.4).

### 5.2 Kinh nghiệm và level

- **XP mỗi ván** (mọi ván online với người thật đã kết thúc):
  - thắng **30**, hòa **20**, thua **10**;
  - ván kết thúc bằng `resign` hoặc `abandon` khi ply < 20 thì **cả hai bên** được 0 XP (cùng ngưỡng chống farm với điểm thưởng).
- **Giới hạn mỗi ngày:** **300 XP**, ngày tính theo giờ Việt Nam.
- **Level:**
  - bắt đầu ở level 1;
  - từ level L lên L+1 cần **100 × L** XP;
  - lưu tổng XP tích luỹ, level suy ra từ tổng XP;
  - level không reset theo mùa, và chỉ giảm khi một ván bị annul (mục 5.8).
- **Thưởng mốc level:**
  - cấu hình bằng danh sách `{level, item_id}`;
  - mỗi lần xử lý một ván của người chơi, trao **mọi mốc có level ≤ level hiện tại** mà người chơi chưa sở hữu vật phẩm, không chỉ các mốc vừa vượt qua;
  - trao ngay trong transaction xử lý outbox.

  *(Quyết định của mình.)* Vì danh sách thưởng được cấu hình sau khi người chơi đã có level, người đã vượt mốc từ trước sẽ nhận thưởng ở ván kế tiếp. Nếu admin đổi vật phẩm của một mốc, người đã vượt mốc cũng nhận vật phẩm mới.

### 5.3 Điểm rank theo mùa

- **Riêng cho từng thể thức** (bullet, blitz, rapid). Chỉ ván **rated** có `category`.
- **Bậc và hạng:** 6 bậc lớn theo tên quân cờ, mỗi bậc chia 3 hạng, mỗi hạng **100 điểm**:

  | Bậc | III | II | I |
  |---|---|---|---|
  | Tốt | 0–99 | 100–199 | 200–299 |
  | Mã | 300–399 | 400–499 | 500–599 |
  | Tượng | 600–699 | 700–799 | 800–899 |
  | Xe | 900–999 | 1000–1099 | 1100–1199 |
  | Hậu | 1200–1299 | 1300–1399 | 1400–1499 |
  | Vua | từ 1500 trở lên, không chia hạng | | |

- **Điểm mỗi ván:**
  - thắng **+20**, hòa **+3**, thua **−15**;
  - thắng người đang ở bậc lớn cao hơn được cộng thêm **+5 cho mỗi bậc chênh lệch**, tối đa **+15**.
- **Sàn bậc:** điểm không xuống dưới điểm thấp nhất của bậc lớn đang đứng. Ví dụ đang ở Mã thì không thấp hơn 300.
- **Chống farm rank** *(quyết định của mình)*: ván rated hiện chỉ có ở phòng riêng, nên hai tài khoản quen nhau có thể đánh qua lại. Vì vậy:
  - ván kết thúc khi ply < **20** bằng `resign`, `abandon` hoặc `agreement` thì **không tính điểm rank** và **không tính vào `games`** cho cả hai bên;
  - với cùng một đối thủ, chỉ **3 ván đầu tiên mỗi ngày** (giờ Việt Nam) ở cùng thể thức được tính điểm rank và `games`;
  - cả hai ngưỡng đều nằm trong `settings` (`rank_min_ply`, `rank_daily_games_per_opponent`).
- **Lưu theo mùa:** mỗi người, mỗi thể thức, mỗi mùa giữ một dòng gồm `points`, `peak_points` (điểm cao nhất trong mùa) và `games`.
- **Người chưa có dòng trong mùa hiện tại:** dòng được tạo khi họ chơi ván rated đầu tiên của mùa, với điểm khởi đầu theo mục 5.4.

### 5.4 Mùa giải

- **Thời lượng:** mỗi mùa là **một tháng dương lịch**, theo giờ Việt Nam: từ 00:00 ngày 1 đến 00:00 ngày 1 tháng sau.
- **Mùa đầu tiên** được tạo tự động khi worker chạy lần đầu, phủ tháng hiện tại.
- **Chuyển mùa** chạy trong một transaction, khi `now ≥ ends_at` của mùa đang mở:
  1. Đánh dấu mùa cũ là `closed`.
  2. Trao **thưởng mùa**: với mỗi người **không đang bị khoá tại thời điểm chuyển mùa** *(quyết định của mình)* và mỗi thể thức có `games ≥ 10` (admin chỉnh được), lấy bậc của `peak_points`, rồi trao vật phẩm của **bậc đó và mọi bậc thấp hơn** có cấu hình mà người chơi chưa sở hữu. Cùng một vật phẩm đạt ở nhiều thể thức chỉ trao một lần.
  3. Tạo mùa mới.
- **Điểm khởi đầu mùa mới:** `max(0, điểm cuối mùa trước − 300)`, tức lùi một bậc lớn, ví dụ Hậu II thành Xe II. Không chơi mùa trước thì bắt đầu từ 0. Áp dụng khi tạo dòng của mùa mới (lúc chơi ván rated đầu tiên), không cần tạo trước cho mọi người.
- **Ván kết thúc sát giờ chuyển mùa:** worker tính điểm rank vào mùa chứa thời điểm `ended_at` của ván. Nếu mùa đó đã đóng thì ván không được tính rank, chỉ tính XP. Ghi rõ trong log.
- **Sau khi chuyển mùa:** publish `Announcement` lên topic `system` báo mùa mới, và `RewardGranted` lên `user:{id}` cho từng người được thưởng.

### 5.5 Sở hữu vật phẩm và cửa hàng

- Thay bảng `purchases` (chưa có code dùng) bằng **`item_grants`**: mỗi dòng là một lần người chơi có được vật phẩm. Các cột:
  - `id`, `user_id`, `item_id`;
  - `source`: `purchase` hoặc `reward`;
  - `ref`: `purchase`, hoặc mã nguồn thưởng như `level:10`, `season:2026-12:blitz:xe`;
  - `price`: 0 với đồ thưởng;
  - `granted_at`, `revoked_at`.

  Ràng buộc unique `(user_id, ref, item_id)` ngăn trao trùng từ cùng một nguồn. Đồ mua thì unique `(user_id, item_id) WHERE source = 'purchase'`, nên mỗi vật phẩm chỉ mua được một lần.
- **`owned`** nghĩa là vật phẩm `is_default`, hoặc có ít nhất một dòng `item_grants` chưa bị thu hồi. Một vật phẩm có thể có nhiều nguồn, ví dụ vừa từ mốc level vừa từ thưởng mùa; thu hồi một nguồn không làm mất vật phẩm nếu nguồn khác vẫn còn.
- **Mất quyền sở hữu khi đang dùng:** nếu vật phẩm bị thu hồi hết nguồn mà đang nằm trong loadout của người chơi, loadout của nhóm đó quay về mặc định (NULL) trong cùng transaction. Ván đang chơi giữ nguyên snapshot.
- `catalog_items` có thêm cột **`reward_only boolean NOT NULL DEFAULT false`**, bổ sung bằng migration mới, không sửa `00002`.
  - `ListCatalog` vẫn trả vật phẩm `reward_only`, kèm cờ đó, để người chơi biết có thể kiếm được.
  - `Buy` vật phẩm `reward_only` → `FailedPrecondition` với thông điệp tiếng Việt: "Vật phẩm này chỉ có được qua phần thưởng."
- **Vật phẩm nào làm đồ thưởng là do chủ dự án chọn**, vì bộ quân đang được làm lại. Mặc định danh sách thưởng rỗng và không vật phẩm nào `reward_only`. Khi cấu hình thưởng tham chiếu một vật phẩm, vật phẩm đó phải được đặt `reward_only = true`; settings tham chiếu vật phẩm không `reward_only` thì bị coi là không hợp lệ và giữ mặc định.

### 5.6 Cấu hình (bảng `settings`)

| Khoá | Mặc định |
|---|---|
| `xp_win`, `xp_draw`, `xp_loss` | 30, 20, 10 |
| `daily_xp_cap` | 300 |
| `rank_win`, `rank_draw`, `rank_loss` | 20, 3, 15 (lưu số dương, khi thua thì trừ) |
| `rank_upset_bonus_per_tier`, `rank_upset_bonus_max` | 5, 15 |
| `season_min_games` | 10 |
| `rank_min_ply` | 20 |
| `rank_daily_games_per_opponent` | 3 |
| `level_rewards` | `[]` (danh sách `{level, item_id}`) |
| `season_rewards` | `{}` (map bậc → `item_id`, bậc là `ma`, `tuong`, `xe`, `hau`, `vua`; bậc Tốt không có thưởng) |

### 5.7 Dữ liệu (migration mới `00005_progression`)

- **`users`:** thêm `xp bigint NOT NULL DEFAULT 0`.
- **`xp_awards`:** khoá chính `(game_id, user_id)`. Các cột `xp int`, `created_at`. Dùng để tính giới hạn mỗi ngày và chống cộng trùng.
- **`seasons`:** `id text PK` dạng `YYYY-MM`, `starts_at`, `ends_at`, `status` (`active` hoặc `closed`). Có unique index đảm bảo chỉ một mùa `active`.
- **`season_ranks`:** khoá chính `(season_id, user_id, category)`. Các cột `points int`, `peak_points int`, `games int`, `updated_at`. Có index `(season_id, category, points DESC)` cho giai đoạn 3.
- **`rank_changes`:** khoá chính `(game_id, user_id)`. Các cột `season_id`, `category`, `delta`, `points_after`, `created_at`.
- **`progression_outbox`:** khoá chính `(game_id, kind)`, với `kind` là `finish` hoặc `annul`. Các cột `created_at`, `processed_at`, `attempts int`, `next_attempt_at`, `last_error text`. Có index trên các dòng chưa xử lý.
- **`item_grants`:** như mục 5.5. Bỏ `purchases`.
- **`xp_awards`** và **`rank_changes`** có thêm `annulled_at`. `rank_changes` có thêm `points_before`, để tính lại `peak_points` khi hoàn.
- **`catalog_items`:** thêm cột `reward_only`.

### 5.8 Annul ván: hoàn lại toàn bộ (chủ dự án chốt)

Khi admin annul một ván đã kết thúc (RPC `AdminGameService.AnnulGame` làm ở giai đoạn 4), transaction annul ghi thêm một dòng `progression_outbox(game_id, kind = 'annul')`. Worker xử lý dòng này như sau, trong một transaction:

1. **Chờ phần cộng xong trước:** nếu dòng `finish` của ván chưa được xử lý, đánh dấu nó là đã xử lý mà không cộng gì, coi như chưa từng có, rồi kết thúc.
2. **Hoàn XP:** với mỗi người chơi, trừ đúng số XP ở `xp_awards` của ván và đặt `annulled_at`. Level suy ra lại từ tổng XP, nên có thể giảm. Giới hạn XP mỗi ngày không cộng bù lại: XP của ván bị annul vẫn tính vào phần đã nhận trong ngày đó.
3. **Hoàn điểm rank** cho mùa chứa ván, kể cả khi mùa đã đóng:
   - trừ `delta`, không áp sàn bậc khi hoàn, chặn dưới ở 0;
   - giảm `games` đi 1;
   - đặt `annulled_at` trên `rank_changes`;
   - tính lại `peak_points` = lớn nhất trong ba giá trị: điểm khởi đầu mùa, `points` mới sau khi hoàn, và `points_after` lớn nhất của các `rank_changes` chưa bị annul cùng mùa. Nhờ vậy `peak_points` không bao giờ thấp hơn điểm khởi đầu hay điểm hiện tại, và annul một ván thua không làm mất thưởng mùa *(sửa sau review Task 17)*.
4. **Thu hồi đồ thưởng không còn đủ điều kiện:**
   - mốc level: thu hồi các nguồn `level:N` có N lớn hơn level mới;
   - nếu mùa đã đóng: tính lại điều kiện thưởng mùa (bậc của `peak_points` mới, `games` mới ≥ `season_min_games`) và thu hồi các nguồn `season:…` không còn đủ điều kiện;
   - thu hồi nghĩa là đặt `revoked_at`, và áp dụng quy tắc loadout ở mục 5.5.
5. **Sau khi commit,** publish `ProgressionUpdated` (số âm) và `RewardRevoked { item_id, source_ref }` lên `user:{id}`.

Giai đoạn 2 làm sẵn phần worker xử lý `kind = 'annul'` và test bằng cách chèn trực tiếp dòng outbox. Giai đoạn 4 chỉ việc ghi dòng outbox trong RPC annul.

Hệ quả cần biết:
- Hoàn điểm rank mà không áp sàn bậc có thể làm người chơi rớt bậc.
- Điểm rank của các ván sau ván bị annul không được tính lại theo chuỗi; chỉ trừ đúng `delta` của ván đó.

### 5.9 API và sự kiện

- **`Me`** và **`PublicProfile`** thêm:
  - `Progress { level, xp, xp_into_level, xp_for_next_level }`;
  - danh sách `SeasonRank { category, tier, division, points, games }` của mùa hiện tại, đủ 3 thể thức; thể thức chưa chơi thì hiện điểm khởi đầu dự kiến.
- **`CatalogItem`:** thêm `bool reward_only`.
- **RPC mới `SeasonService.GetCurrentSeason`:** trả `id`, `starts_at`, `ends_at`. Là RPC public.
- **Sự kiện mới trên `user:{id}`:**
  - `ProgressionUpdated { game_id, xp_gained, level, level_up, category, rank_delta, rank_points, tier, division, granted_item_ids }`;
  - `RewardGranted { item_id, source_ref }`;
  - `RewardRevoked { item_id, source_ref }`.
- **Bậc trong proto:** enum `RankTier` với các giá trị `PAWN`, `KNIGHT`, `BISHOP`, `ROOK`, `QUEEN`, `KING`. Tên tiếng Việt hiển thị là việc của frontend.

## 6. Ràng buộc

- Tuân theo toàn bộ ràng buộc của bản thiết kế gốc và kế hoạch giai đoạn 2:
  - thời gian lấy từ đồng hồ tiêm vào;
  - chỉ publish sau khi commit;
  - thứ tự khoá: `games`, rồi `users` theo id tăng dần, rồi các dòng rank theo `user_id` tăng dần;
  - text hiển thị tiếng Việt nằm trong `apperr`.
- Worker phải idempotent và chạy song song được trên nhiều instance.
- Mất Redis không làm mất XP hay rank: nguồn sự thật là Postgres, Redis chỉ dùng để đẩy sự kiện.

## 7. Để lại cho builder

- Tên chính xác của message, field và query.
- Công thức backoff khi thử lại outbox.
- Cách tách worker thành file và package, miễn đặt cạnh `internal/game` hoặc trong package mới `internal/progression`.
- Chi tiết test, miễn phủ được:
  - chống cộng trùng;
  - giới hạn XP mỗi ngày;
  - sàn bậc;
  - thưởng vượt nhiều mốc cùng lúc;
  - chuyển mùa và lùi bậc;
  - ván kết thúc sát giờ chuyển mùa;
  - không mua được đồ thưởng.
