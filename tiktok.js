const puppeteer = require('puppeteer');
const fs = require('fs').promises;
const path = require('path');

// Cấu hình
const config = {
    delayBetweenUnfollow: 1000, // Delay giữa mỗi lần unfollow (1 giây)
    scrollDelay: 1000, // Delay khi cuộn trang
    cookieFile: 'cookies.json' // File lưu cookie
};

// Helper function để wait
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Hàm lưu cookie
async function saveCookies(page) {
    const cookies = await page.cookies();
    await fs.writeFile(config.cookieFile, JSON.stringify(cookies, null, 2));
    console.log(`💾 Đã lưu ${cookies.length} cookies vào ${config.cookieFile}`);
}

// Hàm convert cookie từ extension
function convertCookieFormat(cookies) {
    if (cookies.length > 0 && cookies[0].sameSite !== undefined) {
        return cookies.map(cookie => ({
            name: cookie.name,
            value: cookie.value,
            domain: cookie.domain,
            path: cookie.path || '/',
            expires: cookie.expirationDate,
            httpOnly: cookie.httpOnly || false,
            secure: cookie.secure || false
        }));
    }
    return cookies;
}

// Hàm load cookie
async function loadCookies(page) {
    try {
        const cookiesString = await fs.readFile(config.cookieFile, 'utf8');
        let cookies = JSON.parse(cookiesString);
        
        console.log(`📋 File cookie có ${cookies.length || Object.keys(cookies).length} entries`);
        
        if (!Array.isArray(cookies)) {
            console.log('⚠️ Cookie đang là object, đang convert sang array...');
            cookies = Object.entries(cookies).map(([name, value]) => ({
                name,
                value: typeof value === 'object' ? value.value : value,
                domain: '.tiktok.com',
                path: '/'
            }));
        }
        
        cookies = convertCookieFormat(cookies);
        
        cookies = cookies.map(cookie => {
            if (!cookie.domain || !cookie.domain.includes('tiktok')) {
                cookie.domain = '.tiktok.com';
            }
            if (!cookie.path) {
                cookie.path = '/';
            }
            return cookie;
        });
        
        const importantCookies = cookies.filter(c => 
            c.name === 'sessionid' || 
            c.name === 'sessionid_ss' || 
            c.name === 'sid_tt' ||
            c.name === 'tt_webid_v2'
        );
        console.log('🔑 Cookie quan trọng:', importantCookies.map(c => c.name).join(', '));
        
        if (importantCookies.length === 0) {
            console.log('⚠️ CẢNH BÁO: Không tìm thấy cookie quan trọng');
        }
        
        await page.setCookie(...cookies);
        console.log(`🍪 Đã load ${cookies.length} cookies từ ${config.cookieFile}`);
        return true;
    } catch (error) {
        console.log('❌ Lỗi khi load cookie:', error.message);
        return false;
    }
}

// Hàm kiểm tra đã đăng nhập chưa
async function checkLoggedIn(page) {
    try {
        console.log('🔍 Đang kiểm tra trạng thái đăng nhập...');
        await page.goto('https://www.tiktok.com/foryou', { 
            waitUntil: 'networkidle2',
            timeout: 30000 
        });
        
        await delay(3000);
        
        const currentUrl = page.url();
        if (currentUrl.includes('/login')) {
            console.log('❌ Bị redirect về trang login - Cookie không hợp lệ');
            return false;
        }
        
        const loginButton = await page.$('[data-e2e="top-login-button"]');
        
        if (loginButton) {
            console.log('❌ Tìm thấy nút login - Chưa đăng nhập');
            return false;
        } else {
            console.log('✅ Không thấy nút login - Có thể đã đăng nhập!');
            return true;
        }
        
    } catch (error) {
        console.log('⚠️ Lỗi khi kiểm tra:', error.message);
        return true;
    }
}

async function autoUnfollow() {
    const browser = await puppeteer.launch({
        headless: false,
        defaultViewport: null,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled',
            '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        ]
    });

    const page = await browser.newPage();
    
    try {
        await page.evaluateOnNewDocument(() => {
            Object.defineProperty(navigator, 'webdriver', {
                get: () => false
            });
        });

        console.log('📱 Đang mở TikTok...');
        
        // Load cookie
        const cookieLoaded = await loadCookies(page);
        
        if (cookieLoaded) {
            await checkLoggedIn(page);
        } else {
            console.log('⚠️ Không load được cookie, hãy đăng nhập thủ công');
            await page.goto('https://www.tiktok.com/login', { 
                waitUntil: 'networkidle2',
                timeout: 60000 
            });
        }
        
        console.log('\n' + '='.repeat(50));
        console.log('📝 HƯỚNG DẪN:');
        console.log('1. Đăng nhập (nếu chưa)');
        console.log('2. Vào trang Following của bạn');
        console.log('3. Chờ trang load xong');
        console.log('4. Nhấn Enter ở đây để bắt đầu unfollow');
        console.log('='.repeat(50) + '\n');
        
        console.log('⏳ Đang chờ bạn vào trang Following...');
        console.log('💡 Nhấn Enter khi đã sẵn sàng...\n');
        
        // Đợi user nhấn Enter
        await new Promise(resolve => {
            process.stdin.once('data', resolve);
        });
        
        // Lưu cookie mới
        await saveCookies(page);
        
        console.log('🚀 Bắt đầu quá trình unfollow...');
        console.log('⚠️ Script sẽ chạy cho đến khi HẾT danh sách following\n');

        let totalUnfollowCount = 0;
        let consecutiveEmptyScrolls = 0;
        let lastScrollPosition = 0;
        const maxEmptyScrolls = 5; // Tăng số lần thử cuộn khi không tìm thấy

        // Vòng lặp chính - chạy cho đến khi hết
        while (consecutiveEmptyScrolls < maxEmptyScrolls) {
            let foundButtonsInThisCycle = false;
            
            // Tìm và unfollow tất cả nút trên màn hình hiện tại
            let followButtons = await findFollowButtons(page);
            
            if (followButtons.length > 0) {
                foundButtonsInThisCycle = true;
                consecutiveEmptyScrolls = 0; // Reset counter
                
                console.log(`🔍 Tìm thấy ${followButtons.length} nút follow`);
                
                // Unfollow tất cả nút tìm được
                for (let i = 0; i < followButtons.length; i++) {
                    try {
                        // Tìm lại buttons vì DOM có thể thay đổi sau mỗi click
                        const currentButtons = await findFollowButtons(page);
                        
                        if (currentButtons.length === 0) break;
                        
                        const button = currentButtons[0]; // Luôn lấy nút đầu tiên
                        
                        // Kiểm tra text của button
                        const buttonText = await page.evaluate(el => el.textContent || el.innerText || '', button);
                        
                        if (buttonText.includes('Following') || 
                            buttonText.includes('Đang follow') ||
                            buttonText.includes('已关注')) {
                            
                            // Cuộn đến button
                            await page.evaluate(el => {
                                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }, button);
                            
                            await delay(500);
                            
                            // Click unfollow
                            await button.click();
                            totalUnfollowCount++;
                            
                            console.log(`✅ Đã unfollow: ${totalUnfollowCount} người`);
                            
                            // Xử lý popup xác nhận nếu có
                            await delay(500);
                            await handleConfirmDialog(page);
                            
                            // Delay ngắn giữa mỗi lần unfollow
                            await delay(config.delayBetweenUnfollow);
                        }
                    } catch (error) {
                        console.log('⚠️ Lỗi khi unfollow:', error.message);
                        continue;
                    }
                }
            } else {
                console.log(`📜 Không tìm thấy nút follow, đang cuộn xuống... (lần ${consecutiveEmptyScrolls + 1}/${maxEmptyScrolls})`);
            }
            
            // Cuộn xuống để load thêm
            const scrolled = await scrollPage(page);
            
            // Kiểm tra xem có cuộn được không
            const currentScrollPosition = await page.evaluate(() => window.pageYOffset);
            
            if (!foundButtonsInThisCycle && currentScrollPosition === lastScrollPosition) {
                consecutiveEmptyScrolls++;
                console.log(`⚠️ Không thể cuộn thêm (lần ${consecutiveEmptyScrolls}/${maxEmptyScrolls})`);
            } else if (!foundButtonsInThisCycle) {
                consecutiveEmptyScrolls++;
            }
            
            lastScrollPosition = currentScrollPosition;
            
            // Đợi một chút để trang load
            await delay(config.scrollDelay);
        }

        console.log(`\n${'='.repeat(50)}`);
        console.log(`🎉 HOÀN THÀNH!`);
        console.log(`📊 Tổng số đã unfollow: ${totalUnfollowCount} người`);
        console.log(`⏱️ Thời gian: ~${Math.round(totalUnfollowCount * config.delayBetweenUnfollow / 60000)} phút`);
        console.log('='.repeat(50));
        
        if (totalUnfollowCount === 0) {
            console.log('\n💡 Không unfollow được ai. Có thể do:');
            console.log('   - Bạn chưa follow ai');
            console.log('   - Chưa ở đúng trang Following');
            console.log('   - TikTok đã thay đổi giao diện');
        }
        
        await saveCookies(page);
        
    } catch (error) {
        console.error('❌ Lỗi:', error.message);
    } finally {
        console.log('\n🔔 Nhấn Ctrl+C để đóng browser hoặc đợi 10 giây...');
        await delay(10000);
        await browser.close();
    }
}

// Hàm tìm nút follow
async function findFollowButtons(page) {
    let followButtons = [];
    
    try {
        // Cách 1: Tìm theo data-e2e
        followButtons = await page.$$('button[data-e2e*="follow"]');
        
        // Cách 2: Tìm theo class
        if (followButtons.length === 0) {
            followButtons = await page.$$('.follow-button');
        }
        
        // Cách 3: Tìm tất cả button và lọc theo text
        if (followButtons.length === 0) {
            await page.evaluate(() => {
                const buttons = Array.from(document.querySelectorAll('button'));
                buttons.forEach(btn => {
                    const text = btn.textContent || btn.innerText || '';
                    if (text.includes('Following') || 
                        text.includes('Đang follow') ||
                        text.includes('已关注')) {
                        btn.setAttribute('data-unfollow-target', 'true');
                    }
                });
            });
            
            followButtons = await page.$$('button[data-unfollow-target="true"]');
            
            // Clear attribute sau khi tìm
            await page.evaluate(() => {
                document.querySelectorAll('button[data-unfollow-target]').forEach(btn => {
                    btn.removeAttribute('data-unfollow-target');
                });
            });
        }
        
        // Cách 4: Tìm theo class chứa "follow"
        if (followButtons.length === 0) {
            followButtons = await page.$$('button[class*="follow" i], button[class*="Follow" i]');
        }
        
        // Lọc chỉ lấy những button có text "Following"
        const validButtons = [];
        for (const button of followButtons) {
            const text = await page.evaluate(el => el.textContent || el.innerText || '', button);
            if (text.includes('Following') || text.includes('Đang follow') || text.includes('已关注')) {
                validButtons.push(button);
            }
        }
        
        return validButtons;
        
    } catch (e) {
        console.log('⚠️ Lỗi khi tìm button:', e.message);
        return [];
    }
}

// Hàm xử lý dialog xác nhận
async function handleConfirmDialog(page) {
    try {
        // Đợi một chút để dialog xuất hiện
        await delay(300);
        
        // Tìm nút xác nhận
        const confirmButtons = await page.$$('button');
        for (const confirmBtn of confirmButtons) {
            const confirmText = await page.evaluate(el => el.textContent || '', confirmBtn);
            if (confirmText === 'Unfollow' || 
                confirmText === 'Bỏ follow' ||
                confirmText === '取消关注') {
                await confirmBtn.click();
                console.log('   📝 Đã xác nhận unfollow');
                break;
            }
        }
    } catch (error) {
        // Không có dialog xác nhận cũng ok
    }
}

// Hàm cuộn trang
async function scrollPage(page) {
    return await page.evaluate(async () => {
        return new Promise((resolve) => {
            const distance = 500;
            const scrollHeight = document.body.scrollHeight;
            const currentPosition = window.pageYOffset;
            
            // Cuộn xuống
            window.scrollBy(0, distance);
            
            // Đợi một chút
            setTimeout(() => {
                // Cuộn lên một chút để trigger lazy load
                window.scrollBy(0, -100);
                setTimeout(() => {
                    window.scrollBy(0, 100);
                    resolve(true);
                }, 200);
            }, 300);
        });
    });
}

// Main function
(async () => {
    console.log('╔════════════════════════════════════════════╗');
    console.log('║     🤖 TikTok Auto Unfollow Script 🤖      ║');
    console.log('║        (Unfollow ALL - No Limit)           ║');
    console.log('╚════════════════════════════════════════════╝');
    console.log('\n⚠️  CẢNH BÁO:');
    console.log('  - Script sẽ unfollow TẤT CẢ người bạn đang follow');
    console.log('  - Việc này có thể vi phạm ToS của TikTok');
    console.log('  - Tài khoản có thể bị hạn chế hoặc khóa');
    console.log('  - Chỉ sử dụng cho mục đích cá nhân\n');
    
    console.log('📝 Cấu hình:');
    console.log(`  - Delay giữa mỗi lần: ${config.delayBetweenUnfollow}ms`);
    console.log(`  - File cookie: ${config.cookieFile}`);
    console.log(`  - Mode: UNFOLLOW TẤT CẢ\n`);
    
    try {
        await fs.access(config.cookieFile);
        console.log('✅ Đã tìm thấy file cookie');
    } catch {
        console.log('⚠️ Chưa có file cookie');
    }
    
    console.log('\nChọn option:');
    console.log('1. Chạy auto unfollow ALL');
    console.log('2. Xóa cookie cũ');
    console.log('\nNhập số (1/2) và nhấn Enter: ');
    
    const choice = await new Promise(resolve => {
        process.stdin.once('data', data => {
            resolve(data.toString().trim());
        });
    });
    
    switch(choice) {
        case '2':
            try {
                await fs.unlink(config.cookieFile);
                console.log('✅ Đã xóa cookie cũ');
            } catch {
                console.log('⚠️ Không có cookie để xóa');
            }
            break;
        case '1':
        default:
            console.log('\n⚠️ CẢNH BÁO CUỐI CÙNG:');
            console.log('Script sẽ unfollow TẤT CẢ người bạn đang follow!');
            console.log('Nhấn Enter để xác nhận hoặc Ctrl+C để hủy...');
            
            await new Promise(resolve => {
                process.stdin.once('data', resolve);
            });
            
            await autoUnfollow();
            break;
    }
    
    process.exit(0);
})();