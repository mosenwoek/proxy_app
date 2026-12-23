const NAME = "贴吧 Cookie 诊断";
try {
    const headers = ($request && $request.headers) || {};
    const keys = Object.keys(headers);
    const cookieKeys = keys.filter(k => k.toLowerCase() === "cookie");
    const cookieVal = cookieKeys.map(k => {
        const v = headers[k];
        return Array.isArray(v) ? v.join("; ") : String(v);
    }).join("; ");
    const allNames = cookieVal.split(/; */).map(s => s.split("=")[0].trim()).filter(Boolean);
    const hasBDUSS = cookieVal.includes("BDUSS=");
    const isH2 = keys.some(k => k.startsWith(":"));
    notify(NAME, "Cookie 诊断",
        "Headers数:" + keys.length + "\nCookie行:" + cookieKeys.length + "\n长度:" + cookieVal.length + "\nBDUSS:" + hasBDUSS + "\nH2:" + isH2 + "\n变量:" + allNames.slice(0, 20).join(","));
    console.log("[DATA] cookies=" + cookieKeys.length + " total=" + cookieVal.length + " BDUSS=" + hasBDUSS);
    if (hasBDUSS) {
        const old = $persistentStore.read("CookieTB") || "";
        if (cookieVal !== old) {
            $persistentStore.write(cookieVal, "CookieTB");
            notify(NAME, "✅ 已保存", "贴吧凭证已写入");
        }
    }
} catch (e) {
    console.log("诊断异常: " + e.message);
}
$done({});
