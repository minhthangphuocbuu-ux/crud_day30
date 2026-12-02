// Mã sản phẩm (SKU) dùng chung cho migrate, setup-db và repository.
// Sản phẩm cũ (products.txt) chưa có code nên sinh theo id: SP-0001.
function codeForId(id) {
    return `SP-${String(id).padStart(4, "0")}`;
}

// Gán code cho mọi document còn thiếu. Phải chạy TRƯỚC khi tạo unique index,
// vì index unique trên field thiếu coi mọi document là null và sẽ báo trùng.
async function assignMissingProductCodes(db) {
    const products = db.collection("products");
    const missing = await products
        .find({ code: { $exists: false } }, { projection: { _id: 1, id: 1 } })
        .toArray();

    let assigned = 0;
    for (const product of missing) {
        let code = codeForId(product.id);
        let suffix = 1;
        while (await products.findOne({ code, _id: { $ne: product._id } }, { projection: { _id: 1 } })) {
            code = `${codeForId(product.id)}-${suffix++}`;
        }
        await products.updateOne({ _id: product._id }, { $set: { code } });
        assigned++;
    }

    return assigned;
}

module.exports = { codeForId, assignMissingProductCodes };
