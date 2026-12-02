# crud_day30

Node.js HTTP API dùng MongoDB Node.js driver thuần, không dùng ORM.

## Cài đặt và cấu hình

1. Cài Node.js 20.12 trở lên.
2. Cài dependencies: npm install
3. Sao chép .env.example thành .env rồi cấu hình:
   - MONGODB_URI: MongoDB local hoặc Atlas URI.
   - MONGODB_DB: tên database, mặc định crud_day30.
   - PORT: cổng HTTP, mặc định 3000.
   - MONGODB_SETUP_URI: URI tùy chọn dùng một lần cho tài khoản có quyền dbAdmin để cài schema/index.
4. Cài schema và index: npm run setup-db
5. Chuyển dữ liệu cũ vào MongoDB (idempotent): npm run migrate
6. (Tuỳ chọn) Thêm khách + 8 đơn mẫu, nâng tồn kho tối thiểu 10 để xem báo cáo và thử đặt hàng: npm run seed-demo
7. Chạy server: npm start

Không commit .env. Với Atlas, dùng tài khoản readWrite cho MONGODB_URI; chỉ dùng tài khoản dbAdmin trong MONGODB_SETUP_URI khi chạy setup-db.

## Thiết kế MongoDB

Cách chia collection, nhúng hay tách, snapshot giá, `$jsonSchema`, index và từng pipeline aggregate được giải thích trong [docs/mongodb-design.md](docs/mongodb-design.md).

## Dữ liệu và API

- GET /products?limit=5: trả về mảng sản phẩm; limit phải là số nguyên dương.
- GET /products/:id: sản phẩm không tồn tại hoặc id sai định dạng trả 404.
- POST /products: nhận name, price, category; code (mã/SKU) và stock, cost tùy chọn. Không gửi code thì server sinh SP-0001, SP-0002… theo id. code là unique index. stock và cost mặc định 0. cost không được trả về client.
- PUT /products/:id: cập nhật name, price, category mà không ghi đè stock hoặc cost.
- PATCH /products/:id: cập nhật các field được phép.
- PATCH /products/:id/stock: body gồm change là số nguyên khác 0; giảm tồn kho dùng phép cập nhật nguyên tử.
- DELETE /products/:id: xoá mềm, phản hồi 204.
- POST /customers: tạo khách hàng với name và email.
- POST /orders: nhận code, customerId và items [{ productId, quantity }]. Server lấy giá hiện tại từ DB và ghi snapshot vào đơn.
- GET /orders?page=1&limit=2: danh sách đơn có phân trang, trả { total, page, limit, totalPages, items }.
- GET /orders/:code: xem đơn, kèm itemCount (số món) do aggregate tính trong DB.
- PATCH /orders/:code/status: chuyển đơn pending sang paid hoặc cancelled.
- GET /reports/revenue/by-customer: doanh thu đã thanh toán theo từng khách ($match, $group, $sort, $lookup, $unwind, $project).
- GET /reports/revenue/summary: tổng doanh thu, số đơn paid, giá trị đơn trung bình, số khách có doanh thu.
- GET /reports/revenue/by-month?from=YYYY-MM-DD&to=YYYY-MM-DD: doanh thu theo tháng, lọc theo khoảng ngày tuỳ chọn.
- GET /reports/products/top?limit=5: sản phẩm bán chạy theo doanh thu ($unwind mảng items rồi $group).
- GET /reports/orders/buckets: phân loại đơn theo tổng tiền bằng $bucket. Boundaries [0, 50000, 100001): 0–49.999đ, 50.000–100.000đ, từ 100.001đ. Các đường dẫn tương đương: /reports/orders/amount-buckets, /reports/orders/by-total, /reports/orders.

Ví dụ tạo đơn:

    POST /customers
    { "name": "An", "email": "an@example.com" }

Dùng _id trong phản hồi khách hàng cho customerId:

    POST /orders
    {
      "code": "ORD-001",
      "customerId": "<customer ObjectId>",
      "items": [{ "productId": 1, "quantity": 2 }]
    }

## Migration

Script migrate đọc database.json ở thư mục gốc nếu có, nếu không đọc src/data-sources/products.txt. Nó dùng upsert theo id nên chạy lại không tạo bản ghi trùng. File nguồn được giữ nguyên; chỉ xóa sau khi đã xác nhận dữ liệu trong MongoDB.

Transactions của tạo đơn/hủy đơn cần MongoDB replica set; Atlas đáp ứng yêu cầu này. MongoDB local dạng standalone (mặc định của bộ cài Community/Desktop) trả 503 cho các route tạo/hủy đơn; cách bật replica set một thành viên: [docs/local-mongodb-replicaset.md](docs/local-mongodb-replicaset.md).