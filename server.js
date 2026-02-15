const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const app = express();
const port = 3001;

// 1. 設定伺服器可以解析 JSON (讓我們讀懂前端傳來的帳號密碼)
app.use(express.json());

// ⚠️【修正點 1】這裡改用更穩定的寫法，解決 script.js 找不到的問題
app.use(express.static(__dirname)); 

// 2. 建立或連接資料庫 (如果檔案不存在，它會自動建立一個 shift_scheduler.db)
const db = new sqlite3.Database('./shift_scheduler.db', (err) => {
    if (err) {
        console.error('無法連接資料庫:', err.message);
    } else {
        console.log('已成功連接 SQLite 資料庫');
    }
});

// 3. 初始化資料表
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account TEXT UNIQUE,
        password TEXT,
        role TEXT,
        name TEXT
    )`);
db.run(`CREATE TABLE IF NOT EXISTS system_settings (
    id INTEGER PRIMARY KEY,
    target_month TEXT,
    is_locked INTEGER DEFAULT 0
)`);

// 初始化設定（如果沒資料就塞一筆預設值：2026-03 月，未鎖定）
db.get("SELECT * FROM system_settings WHERE id = 1", (err, row) => {
    if (!row) {
        db.run("INSERT INTO system_settings (id, target_month, is_locked) VALUES (1, '2026-03', 0)");
    }
});

// 新增 leave_requests 表（如果之前沒做的話）
db.run(`CREATE TABLE IF NOT EXISTS leave_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    target_date TEXT,
    shift_type TEXT,
    UNIQUE(user_id, target_date, shift_type) 
)`);
    // 建立預設管理者
    db.get("SELECT * FROM users WHERE account = 'admin'", (err, row) => {
        if (!row) {
            db.run("INSERT INTO users (account, password, role, name) VALUES ('admin', '1234', 'admin', '系統管理員')");
            console.log("已建立預設管理者帳號: admin / 1234");
        }
    });
    
    // 建立預設使用者
    db.get("SELECT * FROM users WHERE account = 'user1'", (err, row) => {
        if (!row) {
            db.run("INSERT INTO users (account, password, role, name) VALUES ('user1', '1234', 'user', '王小明')");
            console.log("已建立預設使用者帳號: user1 / 1234");
        }
    });
});

// 4. 製作「登入 API」
app.post('/login', (req, res) => {
    const { account, password } = req.body; 

    // 去資料庫找人
    const query = "SELECT * FROM users WHERE account = ? AND password = ?";
    db.get(query, [account, password], (err, row) => {
        if (err) {
            res.status(500).json({ success: false, message: "資料庫錯誤" });
        } else if (row) {
            // ⚠️【修正點 2】這裡幫你把括號排版整理好，比較不容易看錯
            res.json({ 
                success: true, 
                message: `歡迎回來，${row.name} (${row.role})`, 
                user: {
                    id: row.id,
                    name: row.name,
                    role: row.role
                }
            });
        } else {
            res.json({ success: false, message: "帳號或密碼錯誤" });
        }
    });
});

// 1. 取得目前系統設定與該使用者的預假資料
app.get('/api/user-status', (req, res) => {
    const userId = req.query.userId;
    
    // 同時查詢系統設定與該使用者的假單
    db.get("SELECT * FROM system_settings WHERE id = 1", (err, settings) => {
        db.all("SELECT target_date, shift_type FROM leave_requests WHERE user_id = ?", [userId], (err, leaves) => {
            res.json({
                settings: settings,
                leaves: leaves // 格式如: [{target_date: '2026-03-01', shift_type: 'day'}, ...]
            });
        });
    });
});

// 2. 更新預假 (新增或刪除)
app.post('/api/update-leave', (req, res) => {
    const { userId, date, shift, action } = req.body;

    // 先檢查系統是否鎖定
    db.get("SELECT is_locked FROM system_settings WHERE id = 1", (err, row) => {
        if (row.is_locked) {
            return res.json({ success: false, message: "系統已鎖定，無法修改" });
        }

        if (action === 'add') {
            db.run("INSERT OR IGNORE INTO leave_requests (user_id, target_date, shift_type) VALUES (?, ?, ?)", 
                [userId, date, shift], (err) => {
                res.json({ success: true });
            });
        } else {
            db.run("DELETE FROM leave_requests WHERE user_id = ? AND target_date = ? AND shift_type = ?", 
                [userId, date, shift], (err) => {
                res.json({ success: true });
            });
        }
    });
});

// 5. 啟動伺服器
app.listen(port, () => {
    console.log(`伺服器已啟動： http://localhost:${port}`);
});

// 【新增】批次儲存預假 (按下儲存按鈕後觸發)
app.post('/api/save-leaves-batch', (req, res) => {
    const { userId, targetMonth, leaves } = req.body; 
    // leaves 是一個陣列，例如: [{date: '2026-03-01', shift: 'day'}, ...]

    // 1. 檢查是否鎖定
    db.get("SELECT is_locked FROM system_settings WHERE id = 1", (err, row) => {
        if (row && row.is_locked) {
            return res.json({ success: false, message: "系統已鎖定，無法修改" });
        }

        // 2. 使用 Transaction (交易) 確保資料一致性
        db.serialize(() => {
            // A. 先刪除該使用者「這個月份」所有的舊紀錄
            // 我們利用 targetMonth (如 '2026-03') 來刪除符合日期的資料
            const deleteQuery = `DELETE FROM leave_requests WHERE user_id = ? AND target_date LIKE ?`;
            db.run(deleteQuery, [userId, `${targetMonth}%`], (err) => {
                if (err) return res.json({ success: false, message: "刪除舊資料失敗" });

                // B. 把新的勾選資料一筆一筆寫進去
                const insertStmt = db.prepare("INSERT INTO leave_requests (user_id, target_date, shift_type) VALUES (?, ?, ?)");
                
                leaves.forEach(leaf => {
                    insertStmt.run(userId, leaf.date, leaf.shift);
                });
                
                insertStmt.finalize();
                res.json({ success: true, message: "儲存成功！" });
            });
        });
    });
});

app.post('/api/admin/update-settings', (req, res) => {
    const { target_month, is_locked } = req.body;
    
    // 如果有傳月份就改月份，有傳鎖定就改鎖定
    if (target_month !== null && target_month !== undefined) {
        db.run("UPDATE system_settings SET target_month = ? WHERE id = 1", [target_month]);
    }
    if (is_locked !== null && is_locked !== undefined) {
        db.run("UPDATE system_settings SET is_locked = ? WHERE id = 1", [is_locked]);
    }
    
    res.json({ success: true });
});

// 1. 取得所有使用者清單
app.get('/api/admin/users', (req, res) => {
    db.all("SELECT id, username, name, role FROM users", [], (err, rows) => {
if (err) {
            console.error("❌ 無法取得使用者清單:", err.message);
            // 即使錯誤也要回傳 JSON，否則前端會噴 Unexpected end of JSON input
            return res.status(500).json([]); 
        }
        res.json(rows || []); // 確保至少回傳空陣列
    });
});

// 2. 新增使用者
app.post('/api/admin/users', (req, res) => {
    const { username, password, name, role } = req.body;
    db.run("INSERT INTO users (username, password, name, role) VALUES (?, ?, ?, ?)", 
        [username, password, name, role || 'staff'], function(err) {
        if (err) return res.json({ success: false, message: "帳號已存在或資料錯誤" });
        res.json({ success: true, id: this.lastID });
    });
});

// 3. 修改使用者資料
app.put('/api/admin/users/:id', (req, res) => {
    const { name, role, password } = req.body;
    const userId = req.params.id;
    
    // 如果有傳密碼就更新密碼，沒傳就更新名稱跟角色
    if (password) {
        db.run("UPDATE users SET name = ?, role = ?, password = ? WHERE id = ?", [name, role, password, userId]);
    } else {
        db.run("UPDATE users SET name = ?, role = ? WHERE id = ?", [name, role, userId]);
    }
    res.json({ success: true });
});

// 4. 刪除使用者
app.delete('/api/admin/users/:id', (req, res) => {
    const userId = req.params.id;
    // 刪除使用者及其預假紀錄
    db.run("DELETE FROM users WHERE id = ?", [userId], () => {
        db.run("DELETE FROM leave_requests WHERE user_id = ?", [userId]);
        res.json({ success: true });
    });
});