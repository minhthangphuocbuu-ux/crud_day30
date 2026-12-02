const { MongoClient } = require("mongodb");
const { MONGODB_URI, MONGODB_DB } = require("./config");
const AppError = require("../utils/AppError");

// MongoDB standalone (bản cài mặc định của MongoDB Community/Desktop) không
// chạy được transaction. Trả 503 kèm hướng dẫn thay vì lỗi 500 khó hiểu.
function isTransactionUnsupported(error) {
    return error.code === 20 && /replica set|mongos|Transaction numbers/i.test(error.message);
}

let client;
let database;
let connection;

async function connect() {
    if (database) return database;
    if (!MONGODB_URI) {
        throw new Error("MONGODB_URI is not configured in the project .env file");
    }

    if (!connection) {
        client = new MongoClient(MONGODB_URI);
        connection = client.connect()
            .then(() => {
                database = client.db(MONGODB_DB);
                console.log(`Connected to MongoDB database: ${MONGODB_DB}`);
                return database;
            })
            .catch(async error => {
                const failedClient = client;
                client = undefined;
                database = undefined;
                connection = undefined;
                if (failedClient) await failedClient.close().catch(() => {});
                throw error;
            });
    }

    return connection;
}

async function getDb() {
    return connect();
}

async function collection(name) {
    const db = await getDb();
    return db.collection(name);
}

async function withTransaction(callback) {
    await connect();
    const session = client.startSession();
    try {
        return await session.withTransaction(() => callback(database, session));
    } catch (error) {
        if (isTransactionUnsupported(error)) {
            throw new AppError(
                503,
                "Order transactions require MongoDB running as a replica set. See docs/local-mongodb-replicaset.md"
            );
        }
        throw error;
    } finally {
        await session.endSession();
    }
}

async function close() {
    if (connection) await connection.catch(() => {});
    if (client) await client.close();
    client = undefined;
    database = undefined;
    connection = undefined;
}

module.exports = { connect, getDb, collection, withTransaction, close };
