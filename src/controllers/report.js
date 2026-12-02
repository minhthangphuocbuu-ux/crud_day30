const reportRepository = require("../repository/report");
const sendJson = require("../utils/sendJson");

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(rawValue, name) {
    if (rawValue === null) return { value: null };
    if (!DATE_PATTERN.test(rawValue)) return { error: `${name} must be a date in YYYY-MM-DD format` };

    const date = new Date(`${rawValue}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return { error: `${name} is not a valid date` };
    return { value: date };
}

function parseLimit(rawValue, defaultValue) {
    if (rawValue === null) return { value: defaultValue };
    if (!/^\d+$/.test(rawValue)) return { error: "limit must be a positive integer" };

    const limit = Number(rawValue);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        return { error: "limit must be between 1 and 100" };
    }
    return { value: limit };
}

async function revenueByCustomer(req, res) {
    const report = await reportRepository.revenueByCustomer();
    return sendJson(res, 200, report);
}

async function revenueSummary(req, res) {
    const report = await reportRepository.revenueSummary();
    return sendJson(res, 200, report);
}

async function revenueByMonth(req, res) {
    const from = parseDate(req.query.get("from"), "from");
    if (from.error) return sendJson(res, 400, { message: from.error });
    const to = parseDate(req.query.get("to"), "to");
    if (to.error) return sendJson(res, 400, { message: to.error });
    if (from.value && to.value && from.value >= to.value) {
        return sendJson(res, 400, { message: "from must be earlier than to" });
    }

    const report = await reportRepository.revenueByMonth({
        from: from.value,
        // "to" là ngày cuối cùng được tính nên cộng thêm một ngày rồi dùng $lt.
        to: to.value ? new Date(to.value.getTime() + 24 * 60 * 60 * 1000) : null
    });
    return sendJson(res, 200, report);
}

async function topProducts(req, res) {
    const limit = parseLimit(req.query.get("limit"), 5);
    if (limit.error) return sendJson(res, 400, { message: limit.error });

    const report = await reportRepository.topProducts(limit.value);
    return sendJson(res, 200, report);
}

async function ordersByAmountBucket(req, res) {
    const report = await reportRepository.ordersByAmountBucket();
    return sendJson(res, 200, report);
}

module.exports = { revenueByCustomer, revenueSummary, revenueByMonth, topProducts, ordersByAmountBucket };
