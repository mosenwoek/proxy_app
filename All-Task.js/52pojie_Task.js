/**
 * 吾爱破解签到 · Loon 版 v4（签到逻辑照搬 NobyDa 原版）
 * ------------------------------------------------------------------
 * 抓取：NobyDa 原版 GetCookie（headers['Cookie']，判定 includes('_auth=')）
 * 签到：NobyDa 原版 $.http.put(reqData) —— PUT 方法 + id=2 + GBK 判断关键字
 * 整理：mosen[https://github.com/mosenwoek], moyan[https://t.me/tgxiaoxizf_bot]
 * 更新：2026-12-23
 *
 * 存储key = Cookie52pojie（与混淆版互换兼容）
 * 插件参数：pj_capture / pj_sign / pj_cron / pj_debug
 */

const NAME = "吾爱破解签到";
const COOKIE_KEY = "Cookie52pojie";
const K_DEBUG = "pj_debug";
const K_CLEAR = "pj_clear";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:101.0) Gecko/20100101 Firefox/101.0";
const SITE = "https://www.52pojie.cn";

const isQuanX = typeof $task !== "undefined";
const isLoon = typeof $loon !== "undefined";
const HAS_REQUEST = typeof $request !== "undefined" && $request !== null;
const HAS_RESPONSE = typeof $response !== "undefined" && $response !== null;
const TIMEOUT = (isLoon || isQuanX) ? 20000 : 20;

/* ---------- 插件参数 ---------- */
function pluginArg(name) {
    try {
        if (typeof $argument !== "undefined" && $argument) {
            if (typeof $argument === "object" && name in $argument) return $argument[name];
            if (typeof $argument === "string") {
                const m = $argument.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
                if (m) { try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; } }
            }
        }
    } catch (_) {}
    return undefined;
}
function truthy(v) {
    if (v === true) return true;
    if (v === false || v === undefined || v === null) return false;
    return /^(true|1|on|yes)$/i.test(String(v).trim());
}
function debugOn() {
    const a = pluginArg("pj_debug");
    if (a !== undefined) return truthy(a);
    return /^(true|1)$/i.test(storeRead(K_DEBUG));
}
function dbg(m) { if (debugOn()) console.log("[DEBUG] " + m); }

/* ---------- 存储适配 ---------- */
function storeRead(key) {
    try { return isQuanX ? $prefs.valueForKey(key) : $persistentStore.read(key) || ""; }
    catch (_) { return ""; }
}
function storeWrite(val, key) {
    try {
        if (val === undefined || val === null) {
            return isQuanX ? $prefs.removeValueForKey(key) : $persistentStore.write(null, key);
        }
        return isQuanX ? $prefs.setValueForKey(String(val), key)
                       : $persistentStore.write(String(val), key);
    } catch (e) { console.log("[WARN] 写失败 " + key); return false; }
}

function notify(title, body) {
    try {
        if (isQuanX) $notify(NAME, title, body || "");
        else $notification.post(NAME, title, body || "");
    } catch (e) { console.log("notify failed"); }
}

/* ---------- HTTP（照搬 NobyDa 结构）---------- */
function httpPut(url, headers) {
    return new Promise((resolve, reject) => {
        const opts = { url, headers, timeout: TIMEOUT };
        const done = (err, resp, data) => {
            if (err) {
                const e = typeof err === "string" ? err : (err && (err.message || err.error)) || "网络错误";
                return reject(new Error(e));
            }
            const status = resp && (resp.status || resp.statusCode);
            let text = data;
            if (text && typeof text !== "string") {
                try { text = new TextDecoder("utf-8").decode(text); } catch (_) { text = String(text); }
            }
            resolve({ status, text: String(text || "") });
        };
        try {
            if (isQuanX) {
                opts.method = "PUT";
                $task.fetch(opts).then(r => done(null, r, r.body),
                    e => done(e && (e.error || e.message) || "网络错误"));
            } else {
                $httpClient.put(opts, done);
            }
        } catch (e) { reject(e); }
    });
}

/* ============================================================
 *  抓取 Cookie（NobyDa 原版 GetCookie 逻辑）
 * ============================================================ */
function captureCookie() {
    try {
        const CK = ($request.headers && ($request.headers["Cookie"] || $request.headers["cookie"])) || "";
        dbg("CK 长度 " + CK.length);

        if (CK && CK.includes("_auth=")) {
            storeWrite(CK, COOKIE_KEY);
            notify("Cookie 获取成功 🎉", "吾爱破解登录凭证已保存，每日自动签到");
        } else {
            dbg("Cookie 关键值缺失（无 _auth=），跳过");
        }
    } catch (e) {
        dbg("capture 异常：" + (e && e.message));
    }
    $done({});
}

/* ============================================================
 *  每日签到（照搬 NobyDa 原版：PUT + id=2 + GBK 判断）
 * ============================================================ */
async function doSign() {
    const cookie = storeRead(COOKIE_KEY);

    if (!cookie || !cookie.includes("_auth=")) {
        notify("🚫 未获取到 Cookie", "请先打开吾爱破解并登录，脚本自动抓取");
        return;
    }

    dbg("Cookie 长度 " + cookie.length);

    // NobyDa 原版：PUT + id=2
    const reqData = {
        url: SITE + "/home.php?mod=task&do=apply&id=2",
        headers: {
            Cookie: cookie,
            "User-Agent": UA,
        }
    };

    let msg = "";
    try {
        const resp = await httpPut(reqData.url, reqData.headers);
        dbg("签到 HTTP " + resp.status + "，长度 " + resp.text.length);

        if (resp.status === 403) {
            msg = "服务器暂停签到 ⚠️";
        } else if (/wzws-waf|waf_text_verify|验证码访问|请完成安全验证|Please enable JavaScript/.test(resp.text)) {
            // 网宿 WAF 拦截（JS 挑战 / 文字验证码）—— 脚本无法通过
            msg = "被吾爱破解 WAF 拦截 ⚠️\n请用浏览器打开 52pojie 手动签到，或换出口 IP 再试";
            dbg("WAF 拦截页（长度 " + resp.text.length + "）");
        } else if (resp.text.match(/ÒÑÍê³É|恭喜您|恭喜你|签到成功/)) {
            msg = "签到成功 🎉";
        } else if (resp.text.match(/ÄúÒÑ|下期再来|已签|重复|已提交/)) {
            msg = "今日已签过 ⚠️";
        } else if (resp.text.match(/ÏÈµÇÂ¼|需要先登录|您还未登录/)) {
            msg = "签到失败, Cookie失效 ‼️‼️";
        } else {
            msg = "脚本待更新 ‼️‼️（响应内容见日志）";
            dbg("未知响应头500字：" + resp.text.slice(0, 500));
        }
    } catch (e) {
        msg = "签到失败 ‼️‼️ " + (e.message || "");
    }

    notify(msg);
    console.log("[DATA] " + msg);
}

/* ============================================================
 *  入口
 * ============================================================ */
if (HAS_REQUEST && !HAS_RESPONSE) {
    captureCookie();
} else if (HAS_RESPONSE) {
    $done({});
} else {
    doSign()
        .catch(e => notify("❌ 运行失败", (e && e.message) || String(e)))
        .then(() => $done());
}
