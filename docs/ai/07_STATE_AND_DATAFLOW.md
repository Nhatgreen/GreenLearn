# 07_STATE_AND_DATAFLOW.md — Quản Lý Trạng Thái & Luồng Dữ Liệu ViTudy

> **Commit Hash:** `74d4cc0`  
> **Cập nhật lần cuối:** `2026-11-07`

---

## 1. Các Trạng Thái Toàn Cục (Global Contexts)

### 1. `StudySpaceContext`
* **Vị trí file:** [`src/context/StudySpaceContext.tsx:L1-L620`](file:///F:/AppMaking/ViTudy/src/context/StudySpaceContext.tsx#L1-L620)
* **Trạng thái cốt lõi & Phương thức quản lý:**
  * `spaces: StudySpace[]`: Danh sách bàn học của người dùng.
  * `activeSpaceId: string`: ID bàn học hiện hành.
  * `renameSpace(spaceId: string, newName: string): Promise<boolean>`: Đổi tên bàn học, cập nhật `updatedAt`, đồng bộ `localStorage` và Supabase Cloud.
  * `deleteSpaces(spaceIds: string[]): Promise<boolean>`: Xóa đơn lẻ hoặc hàng loạt bàn học.
  * `createSpace(name, subject)` / `createSpaceFromTemplate`: Tạo bàn học mới hoặc từ mẫu.
  * `transform: CanvasTransform`: Toạ độ camera `{ x, y, scale }`. Mặc định `{ x: 0, y: 0, scale: 1.0 }`.
  * `selectedItemId: string | null`: ID vật thể đang được chọn (đưa lên `zIndex` cao nhất).
  * `activeTool: 'cursor' | 'pen' | 'highlighter' | 'eraser'`: Công cụ tương tác bàn học.
  * `strokes: DrawingStroke[]`: Danh sách nét vẽ tay và dạ quang trên mặt bàn.
  * `threads: IntelineThread[]`: Danh sách dây nối trực quan từ sách sang ghi chú.
  * `saveStatus: 'idle' | 'saving' | 'saved' | 'error'`, `saveErrorMessage?: string | null` & `saveCurrentSpaceImmediately(options?)`: Trạng thái đồng bộ Cloud trung thực (không nuốt lỗi từ `StudySpaceService`), auto-save debounce `600ms`, ghi tuần tự theo thứ tự khóa ngoại (`study_spaces` $\rightarrow$ `desk_documents` + `document_pages` $\rightarrow$ `inteline_threads` / `desk_drawings`), tự động chuẩn hóa UUID cho dữ liệu cũ (`src/lib/uuid.ts`), tách ảnh `data:image/` sang IndexedDB `page_images` tránh tràn `localStorage`, flush đồng bộ khi `beforeunload`/`pagehide`/`visibilitychange` (`hidden`) hoặc trước `switchSpace`, kết hợp `OfflineQueue` sắp xếp thứ tự phụ thuộc bảng và chống trùng lặp theo `dedupeKey`.
* **Cơ chế lưu trữ:** Tự động đồng bộ vào `localStorage['greenlearn_spaces']`, `localStorage['greenlearn_active_space_id']`, `localStorage['greenlearn_strokes_<id>']`, IndexedDB (`page_images`, `offline_ops`) và Supabase Cloud khi đã đăng nhập.

### 2. `ViTokenContext`
* **Vị trí file:** [`src/context/ViTokenContext.tsx:L1-L177`](file:///F:/AppMaking/ViTudy/src/context/ViTokenContext.tsx#L1-L177)
* **Trạng thái cốt lõi:**
  * `wallet: ViTokenWallet`: Số dư token (mặc định tặng 50 khi bắt đầu), chuỗi điểm danh streak, lịch sử giao dịch.
  * `aiConfig: AiConfig`: Cấu hình nhà cung cấp AI (`system`, `byok_openai`, `byok_gemini`, `oauth_chatgpt`), model đã chọn, token xác thực.
* **Cơ chế lưu trữ:** Tự động đồng bộ vào `localStorage['vitudy_wallet']` và `localStorage['vitudy_ai_config']`.

---

## 2. Sơ Đồ Luồng Dữ Liệu Tác Vụ Điển Hình (Dataflow Workflows)

### Luồng 1: Bôi Đen Văn Bản Trong Sách $\rightarrow$ Gọi Inteline $\rightarrow$ Ghim Note Nối Dây

```mermaid
sequenceDiagram
    autonumber
    actor User as Người Học
    participant Book as BookSpread (UI)
    participant Popover as Selection Popover
    participant Modal as IntelineModal
    participant Gateway as POST /api/ai/chat
    participant AI as Model AI (Codex/Gemini/OpenAI)
    participant SpaceCtx as StudySpaceContext
    participant Canvas as InfiniteDesk & VisualLinkThreads

    User->>Book: Dùng chuột bôi đen đoạn văn bản / công thức
    Book->>Popover: Kích hoạt nút nổi [✨ Hỏi Inteline] tại toạ độ chuột
    User->>Popover: Nhấn [✨ Hỏi Inteline]
    Popover->>Modal: Mở hộp thoại Inteline kèm đoạn trích dẫn
    User->>Modal: Nhập câu hỏi (hoặc chọn gợi ý tóm tắt/giải thích)
    Modal->>Gateway: Gửi { prompt, context, provider, model }
    Gateway->>AI: Chuyển tiếp tới Codex Backend hoặc Gemini API
    AI-->>Gateway: Trả về câu trả lời phân tích
    Gateway-->>Modal: Phản hồi kết quả AI
    User->>Modal: Nhấn "Ghim ra bàn học"
    Modal->>SpaceCtx: Gọi addIntelineThread({ sourceItemId, text, answer })
    SpaceCtx->>SpaceCtx: Tạo mới Sticky Note vàng ấm chứa lời giải
    SpaceCtx->>Canvas: Cập nhật threads & render đường cong SVG nối dây trực quan
```

---

### Luồng 2: Thao Tác Vẽ Tự Do Bút Dạ Quang & Phím Tắt Alt + Drag

```mermaid
flowchart TD
    Start["Người dùng nhấn chọn Bút Vẽ / Bút Dạ Quang trên HUD"] --> CheckTool{"Công cụ đang chọn?"}
    CheckTool -->|pen / highlighter| MouseDown["Người dùng nhấn chuột xuống mặt bàn"]
    
    MouseDown --> AltCheck{"Đang giữ phím Alt?"}
    AltCheck -->|Có (Alt + Drag)| Pan["Di chuyển góc nhìn bàn học (Pan Canvas)"]
    AltCheck -->|Không (Kéo chuột tự do)| Draw["DeskDrawingInteractionLayer bắt điểm"]
    
    Draw --> StreamPoint["appendPoint({ x, y }) đẩy toạ độ thế giới vào currentStroke"]
    StreamPoint --> Render["DeskDrawingCanvas vẽ đường path SVG tức thì (mix-blend-mode: multiply)"]
    Render --> MouseUp["Nhả chuột: finishStroke() lưu vào strokes mảng toàn cục"]
```

---

### Luồng 3: Xuất Bản Tài Liệu Lên Chợ KnowInherit 85/15

```mermaid
sequenceDiagram
    autonumber
    actor User as Tác Giả Tài Liệu
    participant HUD as BottomLeftKnowledge
    participant Modal as KnowInheritPublishModal
    participant Engine as Local Non-AI NLP Engine
    participant Store as Supabase Listings & ViToken

    User->>HUD: Nhấn "Bán tài liệu" trên chợ KnowInherit
    HUD->>Modal: Mở modal xuất bản tài liệu
    User->>Modal: Chọn tài liệu muốn chia sẻ
    Modal->>Engine: Quét kiểm tra độ độc bản & tính toán điểm AI Quality Score
    Engine-->>Modal: Trả về kết quả: Điểm 85/100, Hạng A (Định giá 15 ViToken)
    User->>Modal: Xác nhận đăng bán
    Modal->>Store: Lưu bản ghi vào know_inherit_listings
    Note over Store: Khi có người mua: Tác giả nhận 85% (12.75 ViToken), sàn thu 15% (2.25 ViToken)
```

---

### Luồng 4: Học Nhóm Trực Tuyến & Đồng Bộ Hoạt Động Thời Gian Thực (Multiplayer Realtime Sync)

```mermaid
sequenceDiagram
    autonumber
    actor Host as Chủ Bàn (Host)
    participant HostCtx as Host StudySpaceContext
    participant Channel as Supabase Realtime (room-XYZ)
    participant GuestCtx as Guest StudySpaceContext
    actor Guest as Bạn Học (Guest)

    Host->>HostCtx: Mở modal "Mời bạn cùng học" -> gọi startHostingRoom()
    HostCtx->>HostCtx: URL cập nhật ?room=XYZ&perm=view_only (replaceState)
    HostCtx->>Channel: Subscribe & track Presence { id, name, role: 'owner' }
    Guest->>GuestCtx: Mở link có ?room=XYZ&perm=view_only
    GuestCtx->>Channel: Subscribe & track Presence { id, name, role: 'viewer' }
    Channel-->>HostCtx: Presence sync: Bạn học xuất hiện trong danh sách!
    Channel-->>GuestCtx: Presence sync: Chủ phòng & Bạn học kết nối!
    GuestCtx->>Channel: Broadcast REQUEST_SPACE_STATE
    Channel-->>HostCtx: Nhận yêu cầu nạp trạng thái
    HostCtx->>Channel: Broadcast SYNC_SPACE_STATE (items, strokes)
    Channel-->>GuestCtx: Guest nhận và hiển thị bàn học y hệt Host
    Note over Host,Guest: Khi di chuyển đồ, lật trang sách, vẽ nét:
    Host->>Channel: Broadcast DeskAction (ITEM_MOVE, PAGE_TURN, DRAW_STROKE)
    Channel-->>GuestCtx: Áp dụng thay đổi tức thì (chặn echo loop)
```
