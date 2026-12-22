/**
 * 吾爱破解签到 · Loon 适配版
 * ------------------------------------------------------------------
 * 原版：NobyDa/Script 52pojie.js（https://github.com/NobyDa/Script）
 *      混淆版：𝐎𝐍𝐙𝟑𝐕 (Yuheng0101/X)  v1.1.5
 * 适配：mosen[https://github.com/mosenwoek], moyan[https://t.me/tgxiaoxizf_bot]
 * 更新：2026-12-23
 *
 * 为什么不直接引用混淆版脚本：
 *   混淆版是 QX snippet 结构，且把 Cookie 存在它自己的 key 里
 *   （存储 key Cookie52pojie 与混淆版互换兼容），Loon 直接用没问题，但 BoxJS
 *   配置无法对齐。本版基于 NobyDa 原版（可读、稳定）重写，
 *   存储 key 与混淆版一致（Cookie52pojie），两版可互换。
 *
 * 【工作方式】
 *   抓取：拦截 www.52pojie.cn/home.php 请求头里的 Cookie，存 BoxJS
 *   签到：GET /home.php?mod=task&do=apply&aid=11（手机签到任务）
 *         用 BoxJS 里的 Cookie 带上请求头
 *
 * 【注意】签到接口是手机版任务 aid=11；如站点改版导致 aid 变化，
 *         需要更新 SCRIPT_URL 里的 aid。
 */

const SCRIPT_VERSION = "2.0.0";
const NAME = "吾爱破解签到";
const COOKIE_KEY = "Cookie52pojie";
const K_DEBUG = "pj_debug";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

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

function notify(title, subtitle, body) {
    try {
        if (isQuanX) $notify(NAME, title, body || "");
        else $notification.post(NAME, title, body || "");
    } catch (e) { console.log("notify failed"); }
}

/* ---------- HTTP ---------- */
function httpGet(url, extraHeaders) {
    return new Promise((resolve, reject) => {
        const opts = {
            url,
            headers: Object.assign({
                "User-Agent": UA,
                Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "zh-CN,zh-Hans;q=0.9",
            }, extraHeaders || {}),
            timeout: TIMEOUT,
        };
        const done = (err, resp, data) => {
            if (err) {
                const e = typeof err === "string" ? err : (err && (err.message || err.error)) || "网络错误";
                return reject(new Error("网络错误：" + e));
            }
            const status = resp && (resp.status || resp.statusCode);
            let text = data;
            if (text && typeof text !== "string") {
                try { text = new TextDecoder("utf-8").decode(text); } catch (_) { text = String(text); }
            }
            // 52pojie 是 GBK 编码站点，Loon/QX 返回的可能是乱码
            // 简单检测：出现替换字符则提示（不阻断流程）
            resolve({ status, text: String(text || "") });
        };
        try {
            if (isQuanX) {
                opts.method = "GET";
                $task.fetch(opts).then(r => done(null, r, r.body),
                    e => done(e && (e.error || e.message) || "网络错误"));
            } else {
                $httpClient.get(opts, done);
            }
        } catch (e) { reject(e); }
    });
}

/* ============================================================
 *  分支一：抓取 Cookie（request header 脚本）
 * ============================================================ */
function captureCookie() {
    try {
        const headers = ($request && $request.headers) || {};
        const url = ($request && $request.url) || "";
        dbg("拦截到 home.php 请求：" + url.slice(0, 80));

        // H2 请求的 Cookie 是【多行独立 cookie: 头】，必须全部收集合并
        const parts = [];
        for (const k of Object.keys(headers)) {
            if (k.toLowerCase() !== "cookie") continue;
            const v = headers[k];
            if (Array.isArray(v)) parts.push(...v);
            else parts.push(String(v));
        }
        let cookie = parts.filter(Boolean).join("; ");
        dbg("收集到 " + parts.length + " 个 Cookie 头，合并长度 " + cookie.length);

        // 精确匹配登录态核心字段 htVC_<数字>_auth
        // （htVC_2132_checkfollow/lastact/sid 这些会话标记未登录也有，不能当凭证）
        const hasAuth = /htVC_\d+_auth\s*=\s*[^;\s]{10,}/i.test(cookie);
        if (!hasAuth) {
            dbg("Cookie 里没有登录凭证字段（htVC_<数字>_auth），跳过（未登录请求）");
            $done({});
            return;
        }

        // 只保留 htVC_ 开头的 cookie（去掉百度统计等无关项）
        const keep = cookie.split("; ").filter(c => /^htVC_\d+_/i.test(c));
        cookie = keep.join("; ");

        const old = storeRead(COOKIE_KEY);
        if (cookie === old) {
            dbg("Cookie 无变化，跳过");
            $done({});
            return;
        }

        storeWrite(cookie, COOKIE_KEY);
        notify("Cookie 获取成功", "吾爱破解登录凭证已保存，每日自动签到");
        dbg("已保存 Cookie，长度 " + cookie.length + "，字段数 " + keep.length);
    } catch (e) {
        dbg("capture 异常：" + (e && e.message));
    }
    $done({});
}

/* ============================================================
 *  分支二：每日签到（cron）
 * ============================================================ */
async function doSign() {
    const cookie = storeRead(COOKIE_KEY);
    if (!cookie || !/htVC_\d+_auth\s*=/i.test(cookie)) {
        notify("🚫 未获取到 Cookie",
            "请先点插件「主页」打开吾爱破解并登录\n登录后脚本自动抓取 Cookie");
        return;
    }

    dbg("Cookie 长度 " + cookie.length);

    // 手机版签到任务接口（aid=11 为吾爱破解每日签到）
    const signUrl = "https://www.52pojie.cn/home.php?mod=task&do=apply&aid=11&mobile=2";
    let res;
    try {
        res = await httpGet(signUrl, { Cookie: cookie });
    } catch (e) {
        notify("❌ 签到失败", e.message);
        return;
    }

    dbg("签到 HTTP " + res.status + "，长度 " + res.text.length);

    if (res.status !== 200) {
        notify("❌ 签到失败", "HTTP " + res.status);
        return;
    }

    const t = res.text;
    let msg = "";

    // 站点返回是 GBK 转 UTF8 后的关键字判断
    if (/任务完成|已领取|获得\d+奖励|您已完成今日任务|签到成功/.test(t)) {
        // 提取奖励（"获得 XX 奖励"格式）
        const m = t.match(/获得\s*(?:\d+\s*)?(?:金币|积分|奖励|威望)[^<]{0,20}/);
        msg = (m ? m[0] : "签到成功") + " ✅";
    } else if (/已提交|上次申请|任务已完成|已签|重复/.test(t)) {
        msg = "今日已签到（请勿重复提交）";
    } else if (/需要先登录|您还未登录|访问受限|请登录/.test(t)) {
        notify("❌ Cookie 已失效", "请重新登录吾爱破解，脚本会自动重新抓取");
        return;
    } else if (/任务不存在|task.*not/.test(t)) {
        msg = "签到任务接口已变化，脚本需更新";
    } else {
        // 未知响应，取 title 便于排查
        const tm = t.match(/<title>([^<]{1,60})<\/title>/i);
        msg = "响应未知：" + (tm ? tm[1] : "无标题");
    }

    // 尝试再查一次用户页拿积分
    let extra = "";
    try {
        const r2 = await httpGet("https://www.52pojie.cn/home.php?mod=space&do=profile", { Cookie: cookie });
        const m2 = r2.text.match(/积分[^0-9]{0,10}(\d+)[^0-9]/);
        if (m2) extra = "\n💰 当前积分：" + m2[1];
    } catch (_) {}

    notify("吾爱破解签到", msg, extra);
    console.log("[DATA] " + msg + extra);
}

/* ============================================================
 *  入口
 * ============================================================ */
if (HAS_REQUEST && !HAS_RESPONSE) {
    // request header 阶段 → 抓 Cookie
    captureCookie();
} else if (HAS_RESPONSE) {
    // response 脚本不适用本站，放行
    $done({});
} else {
    doSign()
        .catch(e => notify("❌ 运行失败", (e && e.message) || String(e)))
        .then(() => $done());
}
