/**
 * Camera Connect VIP 解锁
 * ------------------------------------------------------------------
 * 修复版：原脚本 3 个致命问题
 *
 *  ① JSON.parse 没有 try/catch
 *     响应体为空/non-JSON 时抛异常 → $done 不执行 → 请求卡死
 *     → 这就是「开着脚本 App 就没网络」的直接原因
 *
 *  ② 匹配规则 /^https?:\/traditional-/i 太宽
 *     命中了整个域名下的全部接口，包括 helpCenter / statisticalInfo
 *     这些跟 VIP 无关、且响应可能是空的接口
 *     本版只匹配真正返回 VIP 字段的两个接口
 *
 *  ③ 无条件改写字段
 *     原来是「有 data 就改」，不管这个接口有没有 vip 字段
 *     本版只在【确实存在该字段】时才改，且只覆盖出现的字段
 *
 * 实测依据（HAR 分析）：
 *   traditional-opera.meappstore.top 共 14 个请求，7 个 status=0 超时
 *   7 个成功响应中，只有这两个接口含 vip 字段：
 *     POST /camera/api/configAll/getConfigAll
 *     POST /camera/api/users/iosUserLogin
 */

const FUTURE = "2099-12-31 23:59:59";
const START = "2026-08-23 02:26:02";
const BIG = 99999;

function debugOn() {
    try {
        if (typeof $argument === "object" && $argument !== null) {
            if (typeof $argument.cc_debug === "boolean") return $argument.cc_debug;
        }
        if (typeof $argument === "string" && /(^|&)cc_debug=(true|1)/i.test($argument)) return true;
    } catch (_) {}
    try {
        if (typeof $persistentStore !== "undefined") {
            return String($persistentStore.read("camera_debug") || "") === "true";
        }
    } catch (_) {}
    return false;
}

function dbg(msg) {
    try { if (debugOn()) console.log("[DEBUG] " + msg); } catch (_) {}
}

function patch(target) {
    if (!target || typeof target !== "object") return false;
    let changed = false;
    const set = (k, v) => {
        if (k in target && target[k] !== v) { target[k] = v; changed = true; }
    };
    set("vipState", 1);
    set("perpetualState", 1);
    set("renewState", 1);
    set("vipEndDateTime", FUTURE);
    set("vipEndTime", FUTURE);
    set("vipStartDateTime", START);
    set("vipStartTime", START);
    set("freeNum", BIG);
    set("importImageNum", BIG);
    set("controlCameraNum", BIG);
    set("beautyNum", BIG);
    return changed;
}

(function main() {
    let raw = "";
    try {
        raw = $response.body;
    } catch (e) {
        dbg("取 body 失败: " + e);
        $done({});
        return;
    }

    // 空响应 / 非字符串 → 原样放行，绝不抛异常
    if (!raw || typeof raw !== "string" || raw.trim() === "") {
        dbg("响应体为空，直接放行");
        $done({});
        return;
    }

    let obj;
    try {
        obj = JSON.parse(raw);
    } catch (e) {
        dbg("非 JSON 响应，直接放行（" + raw.slice(0, 40) + "）");
        $done({});
        return;
    }

    if (!obj || typeof obj !== "object") {
        $done({});
        return;
    }

    let changed = false;

    // 结构一：getConfigAll → data.{info,adInfo,vipState,...}  ← VIP 字段在 data 顶层
    // 结构二：iosUserLogin → data.{userId,vipState,...}       ← VIP 字段也在 data 顶层
    // 两种都是 data 顶层直接挂 VIP 字段
    if (obj.data && typeof obj.data === "object") {
        changed = patch(obj.data) || changed;
        // 兼容嵌套：data.info.info 里可能有别的字段，但 VIP 字段不在这里
    }

    if (!changed) {
        dbg("没有可改字段，原样放行");
        $done({});
        return;
    }

    dbg("已改写 VIP 字段");
    $done({ body: JSON.stringify(obj) });
})();
