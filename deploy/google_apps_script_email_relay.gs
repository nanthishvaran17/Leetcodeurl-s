/**
 * ==============================================================================
 * NANDHA LEETCODE INTELLIGENCE (NLCI) — LIFETIME FREE GMAIL RELAY (APPS SCRIPT)
 * ==============================================================================
 * 100% Free Forever • Never Expires • No Credit Card • No Custom Domain Required
 * Works on Render / Vercel / Cloud hosts (uses HTTPS Port 443, bypasses SMTP blocks)
 *
 * SETUP (2 Minutes):
 * 1. Open https://script.google.com and sign in with your Gmail account
 *    (e.g. nanthishvaran17@gmail.com or your college Google Workspace email).
 * 2. Click "New project", delete existing code, and paste this entire file.
 * 3. In Project Settings (gear icon) -> Script Properties -> Add script property:
 *      Property: RELAY_SECRET
 *      Value:    <any strong random password, e.g. nlci_secret_2026_xyz>
 *    (Set the exact same value in your .env / Render as APPS_SCRIPT_EMAIL_SECRET)
 * 4. Click "Deploy" -> "New deployment":
 *      - Select type: "Web app"
 *      - Execute as: "Me"
 *      - Who has access: "Anyone"
 * 5. Click "Deploy" and authorize Gmail send permission when prompted.
 * 6. Copy the Web App URL (https://script.google.com/macros/s/.../exec) and set:
 *      APPS_SCRIPT_EMAIL_URL=<that URL>
 *      APPS_SCRIPT_EMAIL_SECRET=<your RELAY_SECRET>
 *      APPS_SCRIPT_SENDER_EMAIL=<your Gmail address>
 *
 * NOTE: Whenever you edit this script later, choose "Deploy" -> "Manage deployments"
 *       -> Edit -> Version: "New version" -> Deploy so changes take effect.
 * ==============================================================================
 */

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function getConfiguredSecret() {
  try {
    var props = PropertiesService.getScriptProperties();
    var propSecret = props.getProperty("RELAY_SECRET");
    if (propSecret && propSecret.trim().length > 0) {
      return propSecret.trim();
    }
  } catch (e) {
    // Ignore property read errors
  }
  return "";
}

function doGet(e) {
  var configuredSecret = getConfiguredSecret();
  var providedSecret = (e && e.parameter && e.parameter.secret) ? String(e.parameter.secret).trim() : "";
  if (configuredSecret && providedSecret !== configuredSecret) {
    return jsonResponse({
      ok: true,
      service: "NLCI Gmail Apps Script Relay",
      authenticated: false
    });
  }
  return jsonResponse({
    ok: true,
    service: "NLCI Gmail Apps Script Relay",
    authenticated: true,
    remainingDailyQuota: MailApp.getRemainingDailyQuota()
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: "EMPTY_REQUEST_BODY" });
    }

    var data = JSON.parse(e.postData.contents);
    var configuredSecret = getConfiguredSecret();
    var providedSecret = data.secret ? String(data.secret).trim() : "";

    if (configuredSecret && providedSecret !== configuredSecret) {
      return jsonResponse({ ok: false, error: "UNAUTHORIZED_INVALID_SECRET" });
    }

    var to = data.to ? String(data.to).trim() : "";
    var subject = data.subject ? String(data.subject) : "";
    var htmlBody = data.htmlBody ? String(data.htmlBody) : "";
    var textBody = data.textBody ? String(data.textBody) : "Please view this email in an HTML-compatible client.";
    var senderName = data.senderName ? String(data.senderName).trim() : "Nandha Engineering College — LeetCode Tracker";

    if (!to || to.indexOf("@") === -1) {
      return jsonResponse({ ok: false, error: "INVALID_RECIPIENT" });
    }
    if (!subject) {
      return jsonResponse({ ok: false, error: "MISSING_SUBJECT" });
    }

    var options = {
      name: senderName,
      htmlBody: htmlBody || textBody
    };

    if (data.replyTo && String(data.replyTo).indexOf("@") !== -1) {
      options.replyTo = String(data.replyTo).trim();
    }

    if (Array.isArray(data.attachments) && data.attachments.length > 0) {
      var blobs = [];
      for (var i = 0; i < data.attachments.length; i++) {
        var att = data.attachments[i];
        if (att && att.content && att.filename) {
          var decoded = Utilities.base64Decode(att.content);
          var mimeType = att.mimeType || "application/octet-stream";
          blobs.push(Utilities.newBlob(decoded, mimeType, att.filename));
        }
      }
      if (blobs.length > 0) {
        options.attachments = blobs;
      }
    }

    if (data.inlineImages && typeof data.inlineImages === "object") {
      var inlineMap = {};
      var hasInline = false;
      for (var cid in data.inlineImages) {
        if (Object.prototype.hasOwnProperty.call(data.inlineImages, cid)) {
          var imgObj = data.inlineImages[cid];
          if (imgObj && imgObj.content) {
            var imgDecoded = Utilities.base64Decode(imgObj.content);
            var imgMime = imgObj.mimeType || "image/gif";
            var imgName = imgObj.filename || (cid + ".gif");
            inlineMap[cid] = Utilities.newBlob(imgDecoded, imgMime, imgName);
            hasInline = true;
          }
        }
      }
      if (hasInline) {
        options.inlineImages = inlineMap;
      }
    }

    MailApp.sendEmail(to, subject, textBody, options);

    return jsonResponse({
      ok: true,
      messageId: "GAS-" + new Date().getTime(),
      remainingDailyQuota: MailApp.getRemainingDailyQuota()
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: "APPS_SCRIPT_SEND_ERROR: " + (err && err.message ? err.message : String(err))
    });
  }
}
