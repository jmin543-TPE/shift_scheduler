// 等待網頁載入完成
document.addEventListener('DOMContentLoaded', () => {
    
    const loginForm = document.getElementById('loginForm');

    loginForm.addEventListener('submit', function(event) {
        event.preventDefault(); // 阻止網頁自動重新整理

        // 1. 抓取使用者在框框裡輸入的帳號密碼
        const accountInput = document.getElementById('account').value;
        const passwordInput = document.getElementById('password').value;

        // 2. 打包要傳給伺服器的資料
        const data = {
            account: accountInput,
            password: passwordInput
        };

        console.log("正在嘗試登入，資料為:", data);

        // 3. 透過 Fetch 傳送給你的 Node.js 伺服器
        fetch('/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        })
        .then(response => response.json()) // 把伺服器傳回來的資料轉成 JSON
        .then(result => {
            if (result.success) {
                // 1. 把使用者的資料存到瀏覽器裡 (像餅乾一樣)
                // 我們存下 id, name, 和 role，下一頁會用到
                localStorage.setItem('currentUser', JSON.stringify(result.user));

                alert("🎉 登入成功！準備跳轉...");

                // 2. 根據身分跳轉到不同頁面
                if (result.user.role === 'admin') {
                    window.location.href = 'admin.html'; // 管理者去後台 (我們先不做這個)
                } else {
                    window.location.href = 'dashboard.html'; // 一般員工去預假大廳
                }
            } else {
                alert("❌ 登入失敗：" + result.message);
            }
        })
        .catch(error => {
            console.error('Error:', error);
            alert('連線伺服器失敗，請確認終端機是否已執行 node server.js');
        });
    });
});