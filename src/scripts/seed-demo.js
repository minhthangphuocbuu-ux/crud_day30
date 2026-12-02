const dataSource = require("../data-sources/mongo-data-source");

// Dữ liệu mẫu để xem báo cáo aggregate trong Compass hoặc qua API.
// Chạy lại nhiều lần không tạo bản ghi trùng: mỗi khách/đơn có khoá tự nhiên
// (email, code) và script bỏ qua bản ghi đã tồn tại.
const CUSTOMERS = [
    { name: "Nguyễn Văn An", email: "an@example.com" },
    { name: "Trần Thị Bình", email: "binh@example.com" },
    { name: "Lê Hoàng Cường", email: "cuong@example.com" }
];

const STATUSES = ["paid", "paid", "pending", "paid", "cancelled", "paid", "paid", "pending"];

async function seed() {
    const db = await dataSource.getDb();
    const products = await db.collection("products")
        .find({ deleted: { $ne: true } }, { projection: { _id: 0, id: 1, name: 1, price: 1 } })
        .sort({ id: 1 })
        .toArray();

    if (products.length === 0) {
        throw new Error("No products found. Run `npm run setup-db` and `npm run migrate` first.");
    }

    const customerIds = [];
    for (const customer of CUSTOMERS) {
        const result = await db.collection("customers").findOneAndUpdate(
            { email: customer.email },
            { $setOnInsert: customer },
            { upsert: true, returnDocument: "after" }
        );
        customerIds.push(result._id);
    }

    // Dữ liệu cũ migrate sang không có stock (mặc định 0), nên đặt hàng sẽ
    // luôn báo 409. Nâng tồn kho tối thiểu để thử được luồng tạo đơn.
    for (const product of products) {
        await db.collection("products").updateOne(
            { id: product.id },
            { $max: { stock: 10 } }
        );
    }

    const now = new Date();
    let inserted = 0;
    let skipped = 0;

    for (let index = 0; index < STATUSES.length; index++) {
        const product = products[index % products.length];
        const quantity = (index % 3) + 1;
        const createdAt = new Date(Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth() - (index % 4),
            5 + index,
            3,
            0,
            0
        ));

        const order = {
            code: `DEMO-${String(index + 1).padStart(3, "0")}`,
            customerId: customerIds[index % customerIds.length],
            items: [{
                productId: product.id,
                name: product.name,
                price: product.price,
                quantity
            }],
            total: product.price * quantity,
            status: STATUSES[index],
            createdAt
        };

        try {
            await db.collection("orders").insertOne(order);
            inserted++;
        } catch (error) {
            if (error.code !== 11000) throw error;
            skipped++;
        }
    }

    console.log(`Customers: ${customerIds.length}`);
    console.log(`Orders inserted: ${inserted}, already existed: ${skipped}`);
    console.log("Product stock raised to at least 10 so orders can be created.");
    console.log("Sample orders do not change product stock; they only serve the revenue reports.");
}

seed()
    .catch(error => {
        console.error("Seed failed:", error.message);
        process.exitCode = 1;
    })
    .finally(() => dataSource.close());
