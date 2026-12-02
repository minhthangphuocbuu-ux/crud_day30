const dataSource = require("../data-sources/mongo-data-source");

// Mọi báo cáo chỉ tính đơn đã trả tiền: đơn pending chưa có doanh thu,
// đơn cancelled đã hoàn kho nên không được cộng vào doanh thu.
const PAID = { $match: { status: "paid" } };

async function revenueByCustomer() {
    const orders = await dataSource.collection("orders");
    return orders.aggregate([
        PAID,
        {
            $group: {
                _id: "$customerId",
                totalRevenue: { $sum: "$total" },
                orderCount: { $sum: 1 }
            }
        },
        { $sort: { totalRevenue: -1 } },
        {
            $lookup: {
                from: "customers",
                localField: "_id",
                foreignField: "_id",
                as: "customer"
            }
        },
        // $lookup luôn trả mảng: khách đã bị xoá thì mảng rỗng và $unwind loại đơn đó.
        { $unwind: "$customer" },
        {
            $project: {
                _id: 0,
                customerId: "$_id",
                name: "$customer.name",
                email: "$customer.email",
                totalRevenue: 1,
                orderCount: 1
            }
        }
    ]).toArray();
}

async function revenueSummary() {
    const orders = await dataSource.collection("orders");
    const [summary] = await orders.aggregate([
        PAID,
        {
            $group: {
                _id: null,
                totalRevenue: { $sum: "$total" },
                paidOrders: { $sum: 1 },
                averageOrderValue: { $avg: "$total" },
                customers: { $addToSet: "$customerId" }
            }
        },
        {
            $project: {
                _id: 0,
                totalRevenue: 1,
                paidOrders: 1,
                averageOrderValue: { $round: ["$averageOrderValue", 0] },
                customerCount: { $size: "$customers" }
            }
        }
    ]).toArray();

    return summary || { totalRevenue: 0, paidOrders: 0, averageOrderValue: 0, customerCount: 0 };
}

async function revenueByMonth({ from, to } = {}) {
    const orders = await dataSource.collection("orders");
    const match = { status: "paid" };
    if (from || to) {
        match.createdAt = {};
        if (from) match.createdAt.$gte = from;
        if (to) match.createdAt.$lt = to;
    }

    return orders.aggregate([
        { $match: match },
        {
            $group: {
                // Gom theo tháng của createdAt (kiểu Date) chứ không phải chuỗi.
                _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "Asia/Ho_Chi_Minh" } },
                totalRevenue: { $sum: "$total" },
                orderCount: { $sum: 1 }
            }
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, month: "$_id", totalRevenue: 1, orderCount: 1 } }
    ]).toArray();
}

async function topProducts(limit) {
    const orders = await dataSource.collection("orders");
    return orders.aggregate([
        PAID,
        // Mỗi đơn có mảng items: $unwind tách thành một document cho mỗi món.
        { $unwind: "$items" },
        {
            $group: {
                _id: "$items.productId",
                // Tên và giá lấy từ snapshot trong đơn, nên sản phẩm đổi tên
                // hay xoá mềm vẫn báo cáo đúng doanh thu lịch sử.
                name: { $last: "$items.name" },
                quantity: { $sum: "$items.quantity" },
                revenue: { $sum: { $multiply: ["$items.price", "$items.quantity"] } }
            }
        },
        { $sort: { revenue: -1, _id: 1 } },
        { $limit: limit },
        { $project: { _id: 0, productId: "$_id", name: 1, quantity: 1, revenue: 1 } }
    ]).toArray();
}

// Phân loại đơn theo tổng tiền bằng $bucket.
// boundaries [0, 50000, 100001) → 0–49.999đ | 50.000–100.000đ | từ 100.001đ.
// Đơn đúng 100.000đ rơi vào nhóm giữa vì cận trên 100001 là mở.
async function ordersByAmountBucket() {
    const orders = await dataSource.collection("orders");
    return orders.aggregate([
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
                bucketOrder: {
                    $switch: {
                        branches: [
                            { case: { $eq: ["$_id", 0] }, then: 0 },
                            { case: { $eq: ["$_id", 50000] }, then: 1 }
                        ],
                        default: 2
                    }
                },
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
        },
        { $sort: { bucketOrder: 1 } },
        { $project: { bucketOrder: 0 } }
    ]).toArray();
}

module.exports = { revenueByCustomer, revenueSummary, revenueByMonth, topProducts, ordersByAmountBucket };
