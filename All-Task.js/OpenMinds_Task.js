/**
 * ============================================================
 *  OpenMinds 公益站 每日免费额度领取
 *  ------------------------------------------------------------------
 *  站点   : https://openminds.one/custom/claim
 *  作者   : mosen[https://github.com/mosenwoek], moyan[https://t.me/tgxiaoxizf_bot]
 *  更新   : 2026-12-06
 *  适用   : Loon / Surge / Stash / Quantumult X / Shadowrocket
 *
 *  工作方式（抓取 + 签到一体）
 *  ------------------------------------------------------------------
 *  ① 抓取：你在网页上登录时，拦截 /api/v1/auth/login 与 /api/v1/auth/refresh
 *          的响应，把 access_token 和 refresh_token 存进 BoxJS。
 *          —— 登录有 Cloudflare Turnstile，无法脚本代登，所以只在首次抓一次。
 *  ② 签到：每天定时用 refresh_token 换新 access_token（这个接口没有人机验证），
 *          再调 /claim/api/daily 领取每日额度，可选顺带领取邀请奖励。
 *
 *  接口（实测）
 *  ------------------------------------------------------------------
 *  refresh : POST /api/v1/auth/refresh      {refresh_token}
 *            ← {code,message,data:{access_token,refresh_token,expires_in,token_type}}
 *            ⚠️ 会轮换 refresh_token，必须回写
 *  status  : GET  /claim/api/status         Authorization: Bearer <access_token>
 *  daily   : POST /claim/api/daily          → {amount:200}
 *  rewards : POST /claim/api/rewards        → 邀请奖励（可无）
 *
 *  存储键
 *  ------------------------------------------------------------------
 *  openminds_access_token     主站 JWT（短命）
 *  openminds_refresh_token    刷新凭证（长命，签到的根）
 *  openminds_saved_at         上次保存时间
 *  openminds_clear            一次性清空开关
 *  openminds_debug            调试开关
 *  openminds_claim_rewards    是否顺带领取邀请奖励
 * ============================================================
 */

const SCRIPT_VERSION = "1.0.0";
const NAME = "OpenMinds";
const BASE = "https://openminds.one";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) " +
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

const K_TOKEN = "openminds_access_token";
const K_REFRESH = "openminds_refresh_token";
const K_SAVED = "openminds_saved_at";
const K_CLEAR = "openminds_clear";
const K_DEBUG = "openminds_debug";
const K_REWARDS = "openminds_claim_rewards";

/* ---------------- 平台适配 ---------------- */
const isQuanX = typeof $task !== "undefined";
const isLoon = typeof $loon !== "undefined";
const isSurgeLike = !isQuanX && !isLoon;
const HAS_REQUEST = typeof $request !== "undefined";
const HAS_RESPONSE = typeof $response !== "undefined";
// Loon / QX 用毫秒，Surge 系用秒
const TIMEOUT = (isLoon || isQuanX) ? 20000 : 20;

const store = {
    read(key) {
        let v;
        try { v = isQuanX ? $prefs.valueForKey(key) : $persistentStore.read(key); }
        catch (_) { v = null; }
        return v === undefined || v === null ? "" : String(v);
    },
    write(value, key) {
        try {
            if (value === undefined || value === null) {
                return isQuanX ? $prefs.removeValueForKey(key) : $persistentStore.write(null, key);
            }
            return isQuanX ? $prefs.setValueForKey(String(value), key)
                           : $persistentStore.write(String(value), key);
        } catch (e) {
            console.log("[WARN] 写 " + key + " 失败: " + (e && e.message));
            return false;
        }
    },
};

/** 插件参数 + 持久化键 双重来源 */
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
    const a = pluginArg("om_debug");
    if (a !== undefined) return truthy(a);
    return /^(true|1)$/i.test(store.read(K_DEBUG));
}

function rewardOn() {
    const a = pluginArg("om_rewards");
    if (a !== undefined) return truthy(a);
    const s = store.read(K_REWARDS);
    return s === "" ? true : /^(true|1)$/i.test(s);
}

function dbg(msg) { if (debugOn()) console.log("[DEBUG] " + msg); }

function notify(title, subtitle, body, attach) {
    try {
        if (isQuanX) $notify(title, subtitle, body, attach);
        else $notification.post(title, subtitle, body, attach);
    } catch (e) { console.log("notify failed: " + (e && e.message)); }
}

/* ---------------- HTTP ---------------- */
function http(method, url, headers, body) {
    return new Promise((resolve, reject) => {
        const opts = {
            url: url,
            headers: Object.assign({ "User-Agent": UA, Accept: "application/json" }, headers || {}),
            timeout: TIMEOUT,
        };
        if (body !== undefined) opts.body = body;

        const finish = (err, resp, data) => {
            if (err) {
                const e = typeof err === "string" ? err : (err && (err.message || err.error)) || JSON.stringify(err);
                dbg("http err: " + e);
                return reject(new Error("网络错误：" + e));
            }
            const status = resp && (resp.status || resp.statusCode);
            let text = data;
            if (text && typeof text !== "string") {
                try { text = new TextDecoder("utf-8").decode(text); } catch (_) { text = String(text); }
            }
            let json = null;
            try { json = JSON.parse(text); } catch (_) {}
            resolve({ status, headers: (resp && resp.headers) || {}, json, raw: text });
        };

        try {
            if (isQuanX) {
                opts.method = method;
                $task.fetch(opts).then(r => finish(null, r, r.body),
                    e => finish(e && (e.error || e.message) ? e.error || e.message : "网络错误"));
            } else {
                const fn = $httpClient[method.toLowerCase()];
                if (typeof fn !== "function") return reject(new Error("当前平台不支持 " + method));
                fn(opts, (err, resp, data) => finish(err, resp, data));
            }
        } catch (e) { reject(e); }
    });
}

function pickHeader(headers, name) {
    const target = name.toLowerCase();
    for (const k of Object.keys(headers || {})) {
        if (k.toLowerCase() === target) {
            const v = headers[k];
            return Array.isArray(v) ? v.join("\n") : String(v);
        }
    }
    return "";
}

/* ============================================================
 *  分支一：响应捕获 —— 抓登录 / 刷新的 token
 * ============================================================ */
function captureTokens() {
    try {
        const url = ($request && $request.url) || "";
        const body = ($response && $response.body) || "";
        const headers = ($response && $response.headers) || {};
        const status = ($response && $response.status) || 0;

        dbg("捕获响应 " + edge(url, 80) + " status=" + status + " bodyLen=" + String(body).length);

        let text = body;
        if (text && typeof text !== "string") {
            try { text = new TextDecoder("utf-8").decode(text); } catch (_) { text = String(text); }
        }

        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        if (!json) { dbg("响应体不是 JSON，跳过"); return; }

        // 兼容两种结构：{data:{...}} 或顶层
        const d = json.data || json;
        const access = d.access_token || d.accessToken;
        const refresh = d.refresh_token || d.refreshToken;

        if (!access && !refresh) { dbg("响应里没有 token 字段，跳过"); return; }

        let changed = false;
        if (access && access !== store.read(K_TOKEN)) {
            store.write(access, K_TOKEN);
            changed = true;
            dbg("已保存 access_token（长度 " + access.length + "）");
        }
        if (refresh && refresh !== store.read(K_REFRESH)) {
            store.write(refresh, K_REFRESH);
            changed = true;
            dbg("已保存 refresh_token（长度 " + refresh.length + "）");
        }
        if (changed) {
            store.write(stamp(), K_SAVED);
            const who = (() => {
                try {
                    const p = access.split(".")[1];
                    const pad = p + "=".repeat((4 - p.length % 4) % 4);
                    const obj = JSON.parse(isQuanX ? "" : atob(pad.replace(/-/g, "+").replace(/_/g, "/")));
                    return obj.email || "";
                } catch (_) { return ""; }
            })();
            notify(NAME + " · 凭证已更新", "✅ 抓取成功",
                (who ? "账号：" + mask(who) + "\n" : "") +
                "已保存刷新凭证，之后每天自动领取\n时间：" + stamp());
        } else {
            dbg("token 无变化，跳过通知");
        }
    } catch (e) {
        console.log("[ERROR] captureTokens: " + (e && e.message));
    }
    $done({});
}

/* ============================================================
 *  分支二：Cron 签到
 * ============================================================ */
async function refreshAccessToken() {
    const refresh = store.read(K_REFRESH);
    if (!refresh) { dbg("没有 refresh_token"); return null; }

    const r = await http("POST", BASE + "/api/v1/auth/refresh",
        { "Content-Type": "application/json" }, JSON.stringify({ refresh_token: refresh }));
    dbg("refresh -> HTTP " + r.status + " " + edge(r.raw, 200));

    if (r.status !== 200 || !r.json) return null;
    const d = r.json.data || r.json;
    if (!d.access_token) return null;

    store.write(d.access_token, K_TOKEN);
    // 刷新会轮换 refresh_token，必须回写，否则下次失效
    if (d.refresh_token) store.write(d.refresh_token, K_REFRESH);
    store.write(stamp(), K_SAVED);
    dbg("refresh 成功，新 token 长度 " + d.access_token.length +
        (d.refresh_token ? "，refresh 已轮换" : ""));
    return d.access_token;
}

async function claimFlow(token) {
    const H = { "Content-Type": "application/json", Authorization: "Bearer " + token };

    // 1. 查状态
    const st = await http("GET", BASE + "/claim/api/status", H);
    dbg("status -> HTTP " + st.status + " " + edge(st.raw, 260));
    if (st.status === 401) return { authFailed: true };
    if (st.status !== 200 || !st.json) return { error: "状态查询失败 HTTP " + st.status };

    const s = st.json;
    const lines = [];
    const money = v => (typeof v === "number" ? "$" + v.toFixed(2) : "未知");

    lines.push("💳 当前余额：" + money(s.balance));
    if (s.target_usd != null) lines.push("🎯 今日额度：" + money(s.target_usd));

    let result = { status: s, claimed: false, amount: 0, msg: "" };

    if (!s.enabled) {
        result.msg = "站点暂停领取";
    } else if (s.claimed_today) {
        result.msg = "今日已领 " + money(s.claimed_amount);
        result.amount = Number(s.claimed_amount) || 0;
    } else if ((s.available == null ? 0 : Number(s.available)) < 0.01) {
        result.msg = "余额已满，用掉一些再来";
    } else {
        // 2. 领取每日额度
        const c = await http("POST", BASE + "/claim/api/daily", H);
        dbg("daily -> HTTP " + c.status + " " + edge(c.raw, 200));
        if (c.status === 200 && c.json && c.json.amount != null) {
            result.claimed = true;
            result.amount = Number(c.json.amount) || 0;
            result.msg = "领取成功，到账 " + money(c.json.amount);
        } else {
            const err = (c.json && (c.json.error || c.json.message)) || ("HTTP " + c.status);
            result.msg = err;
            if (/已经领过/.test(err)) { result.amount = Number(s.claimed_amount) || 0; }
        }
    }

    // 3. 可选：邀请奖励
    if (rewardOn()) {
        try {
            const rw = await http("POST", BASE + "/claim/api/rewards", H);
            dbg("rewards -> HTTP " + rw.status + " " + edge(rw.raw, 160));
            if (rw.status === 200 && rw.json && rw.json.amount != null) {
                result.reward = Number(rw.json.amount) || 0;
                lines.push("🎁 邀请奖励到账：" + money(result.reward));
            }
        } catch (e) { dbg("rewards 异常：" + e.message); }
    }

    // 4. 领完再查一次余额
    try {
        const st2 = await http("GET", BASE + "/claim/api/status", H);
        if (st2.json && st2.json.balance != null) {
            result.balanceAfter = st2.json.balance;
        }
    } catch (_) {}

    result.lines = lines;
    return result;
}

async function checkin() {
    console.log("[INFO] " + NAME + " v" + SCRIPT_VERSION);

    // 一次性清空开关
    if (/^(true|1)$/i.test(store.read(K_CLEAR))) {
        store.write(undefined, K_TOKEN);
        store.write(undefined, K_REFRESH);
        store.write(undefined, K_SAVED);
        store.write("false", K_CLEAR);
        notify(NAME, "🧹 凭证已清空", "请重新在网页登录一次，脚本会自动重新抓取");
        return;
    }

    if (!store.read(K_REFRESH)) {
        notify(NAME, "🚫 尚未获取凭证",
            "请用浏览器打开 openminds.one 登录一次\n" +
            "（登录页有人机验证，只能手动过）\n" +
            "登录后脚本会自动抓取凭证");
        return;
    }

    // 先刷新拿新 token（无 Turnstile）
    let token = null;
    try {
        token = await refreshAccessToken();
    } catch (e) {
        dbg("refresh 异常：" + e.message);
    }

    if (!token) {
        store.write(undefined, K_REFRESH);
        store.write(undefined, K_TOKEN);
        notify(NAME, "❌ 凭证已失效",
            "refresh_token 已过期（通常 30 天以上才过期）\n" +
            "请重新打开 openminds.one 登录一次");
        return;
    }

    const res = await claimFlow(token);

    if (res.authFailed) {
        store.write(undefined, K_REFRESH);
        store.write(undefined, K_TOKEN);
        notify(NAME, "❌ 凭证已失效", "请重新登录 openminds.one");
        return;
    }
    if (res.error) {
        notify(NAME, "⚠️ 领取异常", res.error);
        return;
    }

    const body = (res.lines || []).concat(["📌 " + res.msg]).join("\n");
    const title = res.claimed ? "✅ 领取成功" : (res.amount > 0 ? "✅ 今日已领" : "ℹ️ 无需领取");

    // 不设 openUrl：点击通知走 Loon 默认行为（打开 App，脚本记录里能看到日志）
    notify(NAME + " 每日额度", title, body);

    // 日志里完整打印一份
    console.log("[DATA] " + res.msg);
    (res.lines || []).forEach(l => console.log("[DATA] " + l));
}

/* ---------------- 小工具 ---------------- */
function mask(s) {
    const t = String(s);
    const at = t.indexOf("@");
    if (at < 1) return t.slice(0, 2) + "***";
    return t.slice(0, 2) + "***" + t.slice(at);
}
function stamp() {
    const d = new Date(), p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " +
           p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}
function edge(s, n) {
    const t = String(s || "").replace(/\s+/g, " ");
    return t.length > n ? t.slice(0, n) + "…" : t;
}

/* ============================================================
 *  入口：Response 脚本里 $request 也存在，必须先判 $response
 * ============================================================ */
if (HAS_RESPONSE) {
    captureTokens();
} else if (HAS_REQUEST) {
    // 理论上不会走到（插件只配了 response 规则），保险起见放行
    $done({});
} else {
    checkin()
        .catch(e => notify(NAME, "❌ 运行失败", (e && e.message) || String(e)))
        .then(() => $done());
}
