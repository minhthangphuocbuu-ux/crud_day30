# Thiết kế MongoDB cho shop (Day 34)

Tài liệu này giải thích **vì sao** dữ liệu đơn hàng được chia như trong code, không chỉ liệt kê field. Code tương ứng nằm ở `src/data-sources/schemas.js`, `src/data-sources/setup-database.js`, `src/repository/order.js`, `src/repository/report.js`.

## 1. Ba collection và một collection phụ

```
customers (1) ──────< orders (n)
   _id                 customerId  (reference)
                        items[]    (embedded, snapshot name + price)

products (1) ───────< orders.items[].productId   (reference mềm, không có FK)

counters  ── cấp id tăng dần cho products
```

| Collection | Một document là gì | Quan hệ |
| --- | --- | --- |
| `products` | một món hàng | được tham chiếu từ `orders.items[].productId` |
| `customers` | một khách | được tham chiếu từ `orders.customerId` |
| `orders` | một đơn hàng | chứa mảng `items` nhúng bên trong |
| `counters` | bộ đếm id sản phẩm | không liên quan tới đơn hàng |

### Vì sao `items` nhúng mà `customers` tách?

Câu hỏi quyết định là **app đọc dữ liệu đó cùng nhau hay không**, và **mảng đó có phình mãi không**.

- `items` **nhúng** vào đơn: mở một đơn là cần cả đơn lẫn các món, một đơn chỉ vài món, mảng có trần tự nhiên (không ai đặt 10.000 món một đơn). Một lần đọc là đủ, không phải `$lookup`.
- `customerId` **tách** ra collection `customers`: một khách có nhiều đơn, sửa email/sđt chỉ sửa một document. Nếu nhúng cả khách vào từng đơn thì mỗi lần khách đổi email phải sửa hàng trăm đơn, và dữ liệu dễ lệch nhau.
- Review sản phẩm (nếu làm sau này) cũng **tách** thành collection riêng: mỗi sản phẩm có thể có hàng nghìn review, nhúng vào product thì document phình tới giới hạn **16MB** của MongoDB. Đây là lý do kỹ thuật, không phải sở thích.

## 2. Thiết kế field của `orders`

| Field | Kiểu | Bắt buộc | Ghi chú |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | tự sinh | khoá chính |
| `code` | `string` 1–64 ký tự | có | mã đơn do client gửi, **unique index** |
| `customerId` | `ObjectId` | có | trỏ tới `customers._id`, server tự kiểm tra tồn tại |
| `items` | `array`, ít nhất 1 phần tử | có | nhúng |
| `items[].productId` | `int` | có | trỏ tới `products.id` |
| `items[].name` | `string` | có | **snapshot** tên lúc mua |
| `items[].price` | `int` (VND) | có | **snapshot** giá lúc mua |
| `items[].quantity` | `int` ≥ 1 | có | |
| `total` | `int` (VND) | có | server tính từ `items`, không nhận từ client |
| `status` | `enum` | có | `pending` \| `paid` \| `cancelled` |
| `createdAt` | `date` | có | kiểu `Date`, không lưu chuỗi `"09/11/2026"` |

### `products.code` — mã hàng (SKU)

`products` có thêm `code` (1–32 ký tự `A-Za-z0-9_-`) làm mã hàng, tách khỏi `id` số:

- `id` là khoá nội bộ, do `counters` cấp, client không nên đoán.
- `code` là mã nghiệp vụ (SKU) in lên hoá đơn, **unique index** `uniq_product_code`.
- Sản phẩm cũ trong `products.txt` không có code nên `setup-db`/`migrate` gán `SP-0001`, `SP-0002`… theo `id` trước khi tạo unique index (index unique coi mọi document thiếu field là `null` và sẽ báo trùng).
- `POST /products` nhận `code`; bỏ trống thì server sinh theo id mới. Trùng code → `E11000` → **409**.

### Snapshot giá: vì sao chép `name` và `price` vào đơn

Giá trong `products` là giá **hiện tại**. Hoá đơn phải là giá **lúc khách mua**.

- Nếu đơn chỉ lưu `productId` rồi lúc xem đơn mới đọc `products.price`, tháng sau đổi giá thì hoá đơn cũ tự đổi số tiền — sai về kế toán.
- Vì vậy `items[]` chép `name` + `price` ngay lúc tạo đơn. Đổi giá hôm nay không ảnh hưởng đơn hôm qua.
- Giá do server đọc từ DB. Client có gửi kèm `price` thì controller bỏ qua (body chỉ nhận `productId`, `quantity`); nếu tin giá client gửi thì khách tự sửa giá được.

Hệ quả tốt: báo cáo `top-products` tính doanh thu theo giá lịch sử, sản phẩm đổi tên hay bị xoá mềm vẫn ra đúng số.

## 3. Không có khoá ngoại: server phải tự kiểm tra

MongoDB không có foreign key. `customerId` trỏ tới một `_id` không tồn tại vẫn được ghi vào collection nếu đúng kiểu `objectId`. Vì vậy `createOrder` trong `src/repository/order.js` phải:

1. `findOne({ _id: customerId })` trong `customers` → không thấy thì trả **404**.
2. Với từng `productId`: `findOne({ id, deleted: { $ne: true } })` → không thấy thì **404**, thiếu `stock` thì **409**.
3. Chỉ khi tất cả hợp lệ mới ghi đơn.

Kiểm tra này nằm trong transaction để dữ liệu không bị nửa vời.

## 4. Kiểu dữ liệu: sai kiểu không báo lỗi, nhưng kết quả sai

MongoDB không ép kiểu. `price: "15000"` (chuỗi) vẫn ghi được, nhưng:

- `$gte`/`$lte` theo khoảng giá sẽ so sánh chuỗi với số → sai.
- `$sum` bỏ qua giá trị không phải số → doanh thu thiếu mà không có lỗi.
- `sort` theo giá sẽ xếp chuỗi theo alphabet: `"9000" > "15000"`.

Quy ước của project:

- Tiền VND: **số nguyên** (`int`/`long`), đơn vị đồng. Không dùng `double` cho tiền, không lưu `"15.000đ"`.
- Ngày: kiểu `Date` (`new Date()`), không lưu chuỗi.
- Trạng thái: `string` nằm trong `enum`, không dùng số `0/1/2` khó đọc.

## 5. `$jsonSchema`: để MongoDB tự chặn dữ liệu sai

Schema gắn vào collection bằng `collMod` (xem `src/data-sources/setup-database.js`), hiệu lực với **mọi** đường ghi: server Node, Compass, script, `mongosh`.

```js
// trích schemas.js
orders: {
  bsonType: "object",
  required: ["code", "customerId", "items", "total", "status", "createdAt"],
  additionalProperties: false,
  properties: {
    code: { bsonType: "string", minLength: 1, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" },
    customerId: { bsonType: "objectId" },
    items: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["productId", "name", "price", "quantity"],
        additionalProperties: false,
        properties: {
          productId: { bsonType: "int", minimum: 1 },
          name: { bsonType: "string", minLength: 1 },
          price: { bsonType: ["int", "long"], minimum: 0 },
          quantity: { bsonType: "int", minimum: 1 }
        }
      }
    },
    total: { bsonType: ["int", "long"], minimum: 0 },
    status: { bsonType: "string", enum: ["pending", "paid", "cancelled"] },
    createdAt: { bsonType: "date" }
  }
}
```

Cách đọc nhanh:

| Từ khoá | Ý nghĩa |
| --- | --- |
| `required` | thiếu field này là từ chối |
| `properties` | nếu field có mặt thì phải đúng kiểu; field không nằm trong `required` mà thiếu thì vẫn nhận |
| `bsonType` | `int` số nguyên 32-bit, `long` số nguyên 64-bit, `number` số bất kỳ, `date` ngày, `objectId` id |
| `enum` | chỉ nhận đúng các giá trị liệt kê |
| `additionalProperties: false` | chặn field lạ (ví dụ client tự gửi `status: "paid"`) |

Ghi sai schema, MongoDB trả lỗi `Document failed validation`, ví dụ:

```
MongoServerError: Document failed validation
  details: { operatorName: '$jsonSchema', schemaRulesNotSatisfied: [...] }
```

Server vẫn kiểm tra body trước để trả **400** kèm thông báo dễ hiểu. Schema là **lớp chặn cuối**, không thay thế validate ở controller: 400 nói cho người dùng biết sai gì, validator bảo vệ dữ liệu khỏi mọi tool khác.

`validationLevel`:

- `customers`, `orders`: `strict` — mọi insert/update đều phải qua schema.
- `products`: `moderate` — dữ liệu cũ sau migrate vẫn hợp lệ, nhưng insert mới luôn bị kiểm tra; document đã sai từ trước thì update không bị chặn (tránh khoá dữ liệu lịch sử).

## 6. Index: chặn trùng mã đơn và tăng tốc báo cáo

| Index | Collection | Vì sao |
| --- | --- | --- |
| `uniq_order_code` `{ code: 1 }` unique | `orders` | mạng chậm, khách bấm "Đặt hàng" 2 lần → request thứ hai bị `E11000 duplicate key`, server trả **409**, kho chỉ bị trừ một lần |
| `uniq_customer_email` `{ email: 1 }` unique | `customers` | hai khách không thể cùng email |
| `uniq_product_id` `{ id: 1 }` unique | `products` | id nghiệp vụ không trùng |
| `uniq_product_code` `{ code: 1 }` unique | `products` | mã hàng/SKU không trùng, kể cả khi hai người tạo cùng lúc |
| `idx_orders_status_createdAt` `{ status: 1, createdAt: -1 }` | `orders` | `$match status = paid` + lọc/sắp xếp theo ngày của báo cáo |

Mã đơn là **idempotency key**: client sinh `code` một lần cho một lần bấm, gửi lại đúng code đó khi retry. Unique index biến việc retry thành vô hại thay vì tạo đơn thứ hai.

## 7. Tạo đơn và transaction

Thứ tự trong `createOrder`:

1. Kiểm tra body (code, customerId, items).
2. Mở transaction.
3. Tìm khách → 404 nếu không có.
4. Đọc từng product, chép `name` + `price`, kiểm tra `stock`.
5. `insertOne` đơn với `status: "pending"`.
6. Trừ kho từng món bằng `updateOne` có điều kiện `stock: { $gte: quantity }` (cập nhật nguyên tử).
7. Nếu bất kỳ bước nào lỗi → transaction rollback: **không** có đơn, **không** mất kho.

Vì sao cần transaction: nếu server sập sau khi trừ món 1 và trước khi trừ món 2, không có transaction thì kho đã mất mà đơn không tồn tại. Có transaction thì MongoDB bỏ toàn bộ.

Điều kiện: transaction chỉ chạy trên **replica set** hoặc **mongos** (Atlas mặc định là replica set). MongoDB standalone — bản cài mặc định của MongoDB Community/Desktop — sẽ báo lỗi `Transaction numbers are only allowed on a replica set member or mongos`. Khi đó server trả **503** kèm hướng dẫn thay vì 500. Cách bật replica set cho máy cá nhân: xem [`local-mongodb-replicaset.md`](./local-mongodb-replicaset.md).

Chỉ dùng transaction khi sửa **nhiều document** (đơn + nhiều product). Sửa một document thì `updateOne` có điều kiện đã đủ nguyên tử, không cần transaction.

Huỷ đơn cũng là nhiều document (đổi `status` + hoàn kho từng món) nên cũng nằm trong transaction; đơn `paid` không được huỷ, đơn đã `cancelled` không đổi lại được.

## 8. Aggregate: tính báo cáo trong DB

`aggregate` nhận một mảng các bước (pipeline). Document đi qua từng bước theo thứ tự; bước sau chỉ thấy output của bước trước.

| Bước | Làm gì | Dùng ở báo cáo nào |
| --- | --- | --- |
| `$match` | lọc như filter của `find` | tất cả: chỉ lấy `status: "paid"`, lọc khoảng ngày |
| `$group` | gom theo `_id`, tính `$sum`, `$avg`, `$addToSet` | doanh thu theo khách/tháng, tổng quan |
| `$sort` | sắp xếp | doanh thu giảm dần |
| `$lookup` | ghép document từ collection khác, kết quả **luôn là mảng** | ghép tên/email khách |
| `$project` | chọn, đổi tên, tính field trả ra | bỏ `_id` kỹ thuật, đổi `_id` thành `customerId` |
| `$unwind` | tách mảng thành nhiều document | tách `items` để tính top sản phẩm |
| `$bucket` | chia document vào các nhóm theo biên cho trước | phân loại đơn theo tổng tiền |

### 8.1 Doanh thu theo khách — `GET /reports/revenue/by-customer`

```js
[
  { $match: { status: "paid" } },
  { $group: { _id: "$customerId", totalRevenue: { $sum: "$total" }, orderCount: { $sum: 1 } } },
  { $sort: { totalRevenue: -1 } },
  { $lookup: { from: "customers", localField: "_id", foreignField: "_id", as: "customer" } },
  { $unwind: "$customer" },
  { $project: { _id: 0, customerId: "$_id", name: "$customer.name", email: "$customer.email", totalRevenue: 1, orderCount: 1 } }
]
```

Kết quả:

```json
[
  { "totalRevenue": 74970000, "orderCount": 2, "customerId": "6b10...", "name": "Nguyễn Văn An", "email": "an@example.com" },
  { "totalRevenue": 24990000, "orderCount": 1, "customerId": "6b10...", "name": "Trần Thị Bình", "email": "binh@example.com" }
]
```

Ba điểm dễ sai:

- `"$total"` có `$` là **giá trị field**; `"total"` không `$` chỉ là chuỗi `"total"` — mọi document sẽ gom vào một nhóm và cộng ra 0.
- Sau `$group`, document chỉ còn `_id` và field vừa tính; `customerId`, `items`… **biến mất**. Muốn dùng lại thì đặt vào `_id` hoặc `$first`.
- `$lookup` trả **mảng** `customer: [ {...} ]`, nên phải `$unwind` hoặc `$arrayElemAt` trước khi đọc `customer.name`.

### 8.2 Top sản phẩm — `GET /reports/products/top?limit=5`

```js
[
  { $match: { status: "paid" } },
  { $unwind: "$items" },
  { $group: {
      _id: "$items.productId",
      name: { $last: "$items.name" },
      quantity: { $sum: "$items.quantity" },
      revenue: { $sum: { $multiply: ["$items.price", "$items.quantity"] } }
  } },
  { $sort: { revenue: -1, _id: 1 } },
  { $limit: 5 },
  { $project: { _id: 0, productId: "$_id", name: 1, quantity: 1, revenue: 1 } }
]
```

`$unwind` là bước bắt buộc: `$group` không cộng được phần tử trong mảng. Sau `$unwind`, mỗi đơn có 2 món thành 2 document, mỗi document có một `items` là object.

### 8.3 Doanh thu theo tháng — `GET /reports/revenue/by-month?from=2026-08-01&to=2026-11-30`

```js
[
  { $match: { status: "paid", createdAt: { $gte: ISODate("2026-08-01"), $lt: ISODate("2026-12-01") } } },
  { $group: {
      _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "Asia/Ho_Chi_Minh" } },
      totalRevenue: { $sum: "$total" },
      orderCount: { $sum: 1 }
  } },
  { $sort: { _id: 1 } },
  { $project: { _id: 0, month: "$_id", totalRevenue: 1, orderCount: 1 } }
]
```

`$dateToString` gom theo tháng của field kiểu `Date`. Nếu `createdAt` lưu chuỗi thì không gom được — đây là lý do phần 4 bắt buộc kiểu `Date`. `timezone` để tháng tính theo giờ Việt Nam, tránh đơn tạo lúc 00:30 ngày 1 bị tính sang tháng trước.

### 8.4 Tổng quan — `GET /reports/revenue/summary`

```js
[
  { $match: { status: "paid" } },
  { $group: {
      _id: null,
      totalRevenue: { $sum: "$total" },
      paidOrders: { $sum: 1 },
      averageOrderValue: { $avg: "$total" },
      customers: { $addToSet: "$customerId" }
  } },
  { $project: {
      _id: 0,
      totalRevenue: 1,
      paidOrders: 1,
      averageOrderValue: { $round: ["$averageOrderValue", 0] },
      customerCount: { $size: "$customers" }
  } }
]
```

`_id: null` nghĩa là gom **tất cả** document thành một nhóm. `$addToSet` khử trùng khách rồi `$size` đếm số khách có phát sinh doanh thu.

### 8.5 Phân loại đơn theo tổng tiền — `GET /reports/orders/buckets`

```js
[
  {
    $bucket: {
      groupBy: "$total",
      boundaries: [0, 50000, 100001],
      default: "100001+",
      output: {
        orderCount: { $sum: 1 },
        revenue: { $sum: "$total" },
        orders: { $push: { code: "$code", total: "$total" } }
      }
    }
  },
  {
    $project: {
      _id: 0,
      bucket: {
        $switch: {
          branches: [
            { case: { $eq: ["$_id", 0] }, then: "0 - 49999" },
            { case: { $eq: ["$_id", 50000] }, then: "50000 - 100000" }
          ],
          default: "100001+"
        }
      },
      orderCount: 1,
      revenue: 1,
      orders: 1
    }
  }
]
```

Biên là các mốc: `[0, 50000)` → 0–49.999đ, `[50000, 100001)` → 50.000–100.000đ, đơn từ 100.001đ rơi vào nhóm `default`.

Vì sao cận trên là **100001** chứ không phải 100000: biên trên của `$bucket` là **mở**, nên `[50000, 100000)` sẽ loại đơn đúng 100.000đ sang nhóm cuối. Dùng 100001 thì 100.000 vẫn nằm ở nhóm giữa, đúng yêu cầu.

Các đường dẫn tương đương: `/reports/orders/amount-buckets`, `/reports/orders/by-total`, `/reports/orders`.

### 8.6 Đếm số món của một đơn — `GET /orders/:code`

```js
[
  { $match: { code: "ORD-001" } },
  { $addFields: { itemCount: { $size: "$items" } } }
]
```

`$size` đếm phần tử mảng ngay trong DB, response có thêm `itemCount` cạnh `total` và `items`.

### 8.7 Phân trang danh sách đơn — `GET /orders?page=1&limit=2`

```js
const total = await orders.countDocuments({});
const items = await orders.find({})
  .sort({ createdAt: -1, _id: -1 })
  .skip((page - 1) * limit)
  .limit(limit)
  .toArray();

return { total, page, limit, totalPages: Math.ceil(total / limit), items };
```

`skip/limit` cắt dữ liệu ngay trong DB; `total` lấy bằng `countDocuments` để client biết còn bao nhiêu trang. `limit` chặn 1–100 để không ai kéo cả collection trong một request.

### Vì sao không `find` hết đơn rồi cộng trong JavaScript?

Làm được, nhưng:

- Phải kéo **toàn bộ** đơn (có thể hàng trăm nghìn document, kèm mảng `items`) qua mạng về Node.
- Node phải giữ tất cả trong RAM rồi cộng.
- Aggregate chạy trong DB, chỉ gửi về vài dòng kết quả, và có thể dùng index cho `$match`/`$sort`.

## 9. Chạy thử nhanh

```bash
npm run setup-db     # tạo collection + $jsonSchema + index
npm run migrate      # đưa sản phẩm cũ vào MongoDB
npm run seed-demo   # thêm 3 khách + 8 đơn mẫu, nâng tồn kho tối thiểu 10 (idempotent)
npm start
```

```bash
curl "http://localhost:3000/reports/revenue/by-customer"
curl "http://localhost:3000/reports/revenue/summary"
curl "http://localhost:3000/reports/revenue/by-month?from=2026-08-01&to=2026-11-30"
curl "http://localhost:3000/reports/products/top?limit=5"
curl "http://localhost:3000/reports/orders/buckets"
curl "http://localhost:3000/orders?page=1&limit=2"
curl "http://localhost:3000/orders/DEMO-001"
```

Trong Compass: chọn database → collection `orders` → tab **Aggregations**, dán mảng pipeline ở trên để xem từng bước chạy tới đâu (bật/tắt từng stage).
