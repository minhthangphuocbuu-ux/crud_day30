# Bật replica set cho MongoDB trên máy cá nhân (Windows)

Transaction của MongoDB — dùng khi tạo đơn và khi huỷ đơn — **chỉ chạy trên replica set**. Bản cài mặc định của MongoDB Community (bộ cài kèm MongoDB Compass) chạy **standalone**, nên `POST /orders` sẽ trả:

```
503 Order transactions require MongoDB running as a replica set.
```

Không cần cài thêm phần mềm: chuyển chính MongoDB đang có thành replica set **một thành viên**. Dữ liệu cũ vẫn còn nguyên.

## 0. Kiểm tra trạng thái hiện tại

Mở PowerShell:

```powershell
mongosh --quiet --eval "try { printjson(rs.status()) } catch (e) { print(e.message) }"
```

- Ra `no replset config has been received` → đang standalone, làm tiếp bước 1.
- Ra `"set" : "rs0"` và có `"stateStr" : "PRIMARY"` → đã là replica set, bỏ qua, dùng URI ở bước 3.

## 1. Thêm cấu hình replica set vào mongod.cfg

Mở **Notepad bằng quyền Administrator** (Start → gõ `notepad` → chuột phải → Run as administrator), mở file:

```
C:\Program Files\MongoDB\Server\<version>\bin\mongod.cfg
```

(ví dụ `...\Server\8.0\bin\mongod.cfg`; nếu không thấy, mở `services.msc`, chuột phải service **MongoDB** → Properties → dòng `-f "..."` trong Path to executable chính là đường dẫn file cấu hình.)

Thêm vào **cuối file**, dùng dấu cách để thụt lề, **không dùng tab**:

```yaml
replication:
  replSetName: rs0
```

Lưu file. Không sửa các mục `storage`/`net` đang có.

## 2. Khởi động lại service và khởi tạo replica set

PowerShell **Administrator**:

```powershell
net stop MongoDB
net start MongoDB
```

Rồi khởi tạo (chỉ chạy **một lần**):

```powershell
mongosh --eval "rs.initiate({ _id: 'rs0', members: [ { _id: 0, host: '127.0.0.1:27017' } ] })"
```

Kiểm tra:

```powershell
mongosh --quiet --eval "rs.status().members[0].stateStr"
```

Phải ra `PRIMARY`. Nếu service không start được, xem log:

```
C:\Program Files\MongoDB\Server\<version>\log\mongod.log
```

Lỗi hay gặp: thụt lề `replication:` sai, hoặc file lưu thành `mongod.cfg.txt`.

## 3. Trỏ project vào replica set

Sửa `.env`:

```
MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0
MONGODB_DB=crud_day30
```

Tham số `replicaSet=rs0` là bắt buộc — thiếu nó driver vẫn coi đây là standalone và transaction vẫn lỗi. Sau đó chạy lại `npm start`.

MongoDB Compass: dán đúng URI trên vào ô New Connection. Compass chỉ là giao diện, replica set phải bật ở **server** (bước 1–2).

## Cách khác: Docker

Nếu đã có Docker Desktop:

```powershell
docker run -d --name mongo-rs -p 27017:27017 mongo:7 --replSet rs0 --bind_ip_all
docker exec -it mongo-rs mongosh --eval "rs.initiate()"
```

URI: `mongodb://127.0.0.1:27017/?replicaSet=rs0`.

## Cách khác: MongoDB Atlas

Tạo cluster miễn phí trên Atlas, lấy connection string dạng:

```
mongodb+srv://<user>:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
```

Atlas chạy sẵn replica set nên transaction hoạt động ngay, không cần làm gì thêm.

## Lưu ý

- Replica set một thành viên **không** có dự phòng dữ liệu — nó chỉ bật oplog để transaction chạy được. Đủ cho bài tập, không đủ cho production.
- Nếu đổi lại thành standalone, phải sửa `.env` bỏ `?replicaSet=rs0`, nếu không driver sẽ chờ mãi không kết nối được.
- `rs.initiate` chỉ chạy một lần. Chạy lại sẽ báo `already initialized`.
