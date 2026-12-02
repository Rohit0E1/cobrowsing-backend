const path = require('path');
const fs = require('fs');
const nodemailer = require('nodemailer');

const EMAIL_FROM = process.env.EMAIL_FROM || 'AUUM <noreply@auum.in>';
const ORG_NAME = 'AUUM';
const ORG_EMAIL = process.env.EMAIL_USER || 'noreply@auum.in';
const EVENT_TITLE = 'AUUM Sales CRM';
const LOGO_PATH = path.join(__dirname, '../assets/auum-logo.png');
const LOGO_CID = 'auum-logo';
const CONTACT_URL = 'https://www.auum.in/contact';

let _transport = null;
function getTransport() {
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) return null;
    if (!_transport) {
        _transport = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
        });
    }
    return _transport;
}

function esc(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;');
}

function safeName(str) {
    return String(str).replace(/[\r\n\t]/g, ' ').slice(0, 100);
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function toIcsDate(date) {
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escIcs(str) {
    return String(str).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function normalizeUid(uid) {
    const u = String(uid || 'meet-' + Date.now());
    return u.includes('@') ? u : u + '@auum-sales-crm';
}

function generateIcs(method, sequence, uid, start, end, summary, description, clientEmail, clientName, salesperson) {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//AUUM//AUUM Sales CRM//EN',
        'CALSCALE:GREGORIAN',
        `METHOD:${method}`,
        'BEGIN:VEVENT',
        `UID:${normalizeUid(uid)}`,
        `DTSTAMP:${toIcsDate(new Date())}`,
        `DTSTART:${toIcsDate(start)}`,
        `DTEND:${toIcsDate(end)}`,
        `SEQUENCE:${sequence}`,
        `SUMMARY:${escIcs(summary)}`,
        `DESCRIPTION:${escIcs(description)}`,
        `ORGANIZER;CN=${escIcs(ORG_NAME)}:mailto:${ORG_EMAIL}`,
        `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=${escIcs(clientName)}:mailto:${clientEmail}`
    ];
    if (salesperson && salesperson.email) {
        lines.push(
            `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE;CN=${escIcs(salesperson.name || salesperson.email)}:mailto:${salesperson.email}`
        );
    }
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n');
}

function icsAttachment(method, sequence, uid, start, end, summary, description, clientEmail, clientName, salesperson) {
    return {
        filename: 'meeting.ics',
        content: generateIcs(method, sequence, uid, start, end, summary, description, clientEmail, clientName, salesperson),
        contentType: 'text/calendar; method=' + method
    };
}

function logoAttachment() {
    if (!fs.existsSync(LOGO_PATH)) return null;
    return { filename: 'auum-logo.png', path: LOGO_PATH, cid: LOGO_CID };
}

async function sendEmail(to, subject, html, attachments = [], cc) {
    if (!isValidEmail(to)) {
        console.error('[EMAIL] Invalid email address:', to);
        return { skipped: true };
    }
    const ccAddr = cc && isValidEmail(cc) && cc !== to ? cc : undefined;
    const logo = logoAttachment();
    const list = Array.isArray(attachments) ? attachments : [];
    const allAttachments = logo ? [...list, logo] : list;
    const transport = getTransport();
    if (!transport) {
        console.log('[EMAIL DUMMY] To:', to, ccAddr ? '| Cc: ' + ccAddr : '', '| Subject:', subject);
        console.log('[EMAIL DUMMY] Body preview:', html.replace(/<[^>]+>/g, '').slice(0, 120));
        return { dummy: true };
    }
    const info = await transport.sendMail({ from: EMAIL_FROM, to, cc: ccAddr, subject, html, attachments: allAttachments });
    console.log(`[EMAIL] Sent "${subject}" with ${allAttachments.length} attachment(s), id ${info.messageId}`);
    return info;
}

const WA_API_KEY = process.env.WA_API_KEY;
const WA_FROM = process.env.WA_FROM;
const WA_BASE = 'https://api.aoc-portal.com/v1/whatsapp';

async function sendWhatsAppTemplate(phone, templateName, variables) {
    if (!phone) return;

    if (!WA_API_KEY || !WA_FROM) {
        console.log('[WHATSAPP DUMMY] To:', phone, '| Template:', templateName, '| Vars:', variables);
        return { dummy: true };
    }

    const body = {
        from: WA_FROM,
        campaignName: 'mandake-group-' + templateName,
        to: phone,
        templateName,
        type: 'template',
        components: variables && variables.length > 0 ? [{
            type: 'body',
            parameters: variables.map(v => ({ type: 'text', text: String(v) }))
        }] : undefined
    };

    try {
        const axios = require('axios');
        const res = await axios.post(WA_BASE, body, {
            headers: { apikey: WA_API_KEY, 'Content-Type': 'application/json' }
        });
        console.log('[WHATSAPP] Sent to:', phone, '| Template:', templateName);
        return res.data;
    } catch (e) {
        console.error('[WHATSAPP] Failed:', e.response?.data || e.message);
    }
}

function detailRow(label, value, isLast = false) {
    const border = isLast ? '' : 'border-bottom:1px solid #ede6db;';
    return `
                    <tr>
                      <td width="170" align="left" style="padding:13px 16px 13px 20px;font-size:13px;color:#7c7267;${border}">${label}</td>
                      <td align="left" style="padding:13px 20px 13px 8px;font-size:14px;color:#1a1a1a;font-weight:600;${border}">${esc(value)}</td>
                    </tr>`;
}

function buildEmailHtml({ headerColor, headerBackground, badgeBg, badgeColor, headerLabel, clientName, projectName, advisorName, dateStr, endStr, roomLink, bodyText, noteText, showAction = true, logoSrc = `cid:${LOGO_CID}` }) {
    const joinBtn = roomLink
        ? `<a href="${esc(roomLink)}" style="display:inline-block;background:#1a1a1a;color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:600;padding:13px 32px;text-decoration:none;border-radius:8px;letter-spacing:0.3px;">Join Meeting</a>`
        : '';

    const rows = [];
    if (projectName) rows.push(['Development Project', projectName]);
    if (advisorName) rows.push(['Advisor', advisorName]);
    if (dateStr) rows.push(['Start Time', dateStr]);
    if (endStr) rows.push(['End Time', endStr]);

    const timeCard = rows.length > 0 ? `
            <table width="100%" cellpadding="0" cellspacing="0" style="background:#faf7f3;border:1px solid #e5d9c8;border-radius:10px;margin-bottom:24px;overflow:hidden;">
              <tr>
                <td style="padding:4px 0;">
                  <table width="100%" cellpadding="0" cellspacing="0">
                    ${rows.map(([label, value], i) => detailRow(label, value, i === rows.length - 1)).join('')}
                  </table>
                </td>
              </tr>
            </table>` : '';

    const actionBlock = showAction ? (roomLink ? `
            <p style="margin:0 0 14px;font-size:14px;color:#555555;">Click the button below to join your meeting:</p>
            <p style="margin:0 0 16px;">${joinBtn}</p>
            <p style="margin:0 0 24px;font-size:12px;color:#8c847a;">Or copy this link:<br><a href="${esc(roomLink)}" style="color:#8B6B3F;word-break:break-all;">${esc(roomLink)}</a></p>` : `
            <p style="margin:0 0 24px;font-size:14px;color:#666666;">Your host will share the meeting link shortly.</p>`) : '';

    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f2ed;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f2ed;padding:40px 16px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e8e2d9;border-radius:10px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.06);">

        <tr>
          <td style="padding:20px 36px;background:#ffffff;border-bottom:1px solid #eee8df;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td align="left" style="vertical-align:middle;">
                  <table cellpadding="0" cellspacing="0">
                    <tr>
                      <td style="padding-right:12px;vertical-align:middle;">
                        <img src="${logoSrc}" alt="AUUM" width="28" height="35" style="display:block;border:0;height:35px;width:28px;">
                      </td>
                      <td style="vertical-align:middle;">
                        <p style="margin:0;font-size:16px;font-weight:700;color:#1a1a1a;letter-spacing:1.2px;line-height:1.1;">AUUM</p>
                        <p style="margin:2px 0 0;font-size:10px;color:#7c7267;letter-spacing:1.4px;text-transform:uppercase;line-height:1.1;">SALES CRM</p>
                      </td>
                    </tr>
                  </table>
                </td>
                <td align="right" style="vertical-align:middle;">
                  <span style="display:inline-block;background:${badgeBg};color:${badgeColor};font-size:11px;font-weight:600;padding:6px 12px;border-radius:20px;letter-spacing:0.4px;">${headerLabel}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td style="background-color:${headerColor};background:${headerBackground || headerColor};padding:28px 36px;">
            <p style="margin:0 0 6px;font-size:11px;color:rgba(255,255,255,0.78);letter-spacing:1.6px;text-transform:uppercase;">AUUM Sales CRM</p>
            <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;letter-spacing:0.3px;">${headerLabel}</h1>
          </td>
        </tr>

        <tr>
          <td style="padding:32px 36px 28px;">
            <p style="margin:0 0 10px;font-size:16px;color:#1a1a1a;">Dear <strong>${esc(clientName)}</strong>,</p>
            <p style="margin:0 0 24px;font-size:14px;color:#5c554e;line-height:1.7;">${bodyText}</p>
            ${timeCard}
            ${actionBlock}
            ${noteText ? `<p style="margin:0;font-size:13px;color:#7c7267;line-height:1.6;">${noteText}</p>` : ''}
          </td>
        </tr>

        <tr><td style="height:1px;background:#e8e2d9;"></td></tr>

        <tr>
          <td style="padding:18px 36px;background:#fcfaf7;text-align:center;">
            <p style="margin:0;font-size:11.5px;color:#8c847a;line-height:1.6;">
              <a href="tel:8093644586" style="color:#8c847a;text-decoration:none;">8093644586</a> &middot; <a href="tel:7982828659" style="color:#8c847a;text-decoration:none;">7982828659</a>
              <span style="color:#d6cfc7;">&nbsp;&nbsp;|&nbsp;&nbsp;</span>
              <a href="mailto:tapaswin@auum.in" style="color:#8c847a;text-decoration:none;">tapaswin@auum.in</a> &middot; <a href="mailto:sidharth@auum.in" style="color:#8c847a;text-decoration:none;">sidharth@auum.in</a>
              <span style="color:#d6cfc7;">&nbsp;&nbsp;|&nbsp;&nbsp;</span>
              Gurgaon, IN
            </p>
          </td>
        </tr>

      </table>

      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
        <tr>
          <td style="padding:20px 16px 0;text-align:center;">
            <p style="margin:0 0 4px;font-size:12px;color:#7c7267;">Powered by Auum Platforms &middot; &copy; ${new Date().getFullYear()}</p>
            <p style="margin:0 0 8px;font-size:11.5px;color:#9a9186;">You received this email because a meeting was scheduled for you in AUUM Sales CRM.</p>
            <p style="margin:0;font-size:12px;color:#9a9186;">
              <a href="https://www.auum.in" style="color:#8B6B3F;text-decoration:underline;">auum.in</a>
              &nbsp;&middot;&nbsp;
              <a href="${CONTACT_URL}" style="color:#8B6B3F;text-decoration:underline;">Contact Us</a>
            </p>
          </td>
        </tr>
      </table>

    </td></tr>
  </table>
</body>
</html>`;
}

function formatDateTime(date) {
    return date.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
    });
}

/** `calendarFile: false` when the advisor's own Google Calendar already sent the client a real invite. */
async function sendInvite(clientEmail, clientName, clientPhone, startTime, roomLink, meetingUid, salesperson, { calendarFile = true, projectName = null } = {}) {
    const start = new Date(startTime);
    const end = new Date(start.getTime() + 3600000);
    const dateStr = formatDateTime(start);
    const endStr = formatDateTime(end);
    const uid = meetingUid || ('meet-' + Date.now());

    const html = buildEmailHtml({
        headerColor: '#8B6B3F',
        headerBackground: 'linear-gradient(135deg, #6e522d 0%, #8B6B3F 50%, #b08b57 100%)',
        badgeBg: '#f5efe6',
        badgeColor: '#8B6B3F',
        headerLabel: 'Meeting Invitation',
        clientName,
        projectName,
        advisorName: salesperson && salesperson.name,
        dateStr,
        endStr,
        roomLink,
        bodyText: 'You have been invited to a meeting. Please find the details below and add the calendar invite to your schedule.',
        noteText: calendarFile
            ? 'A calendar file (.ics) is attached — open it to add this meeting to your calendar.'
            : 'A calendar invitation has also been sent to you separately — accept it to add this meeting to your calendar.'
    });

    const attachment = icsAttachment(
        'REQUEST', 0, uid, start, end,
        EVENT_TITLE,
        roomLink ? 'Join your meeting: ' + roomLink : 'Your host will share the meeting link shortly.',
        clientEmail, clientName, salesperson
    );

    await sendEmail(clientEmail, 'You have been invited to a meeting — AUUM', html, calendarFile ? [attachment] : [], salesperson && salesperson.email);

    sendWhatsAppTemplate(clientPhone, 'mandake-group_invite_v2', [
        safeName(clientName),
        dateStr,
        roomLink || 'Link will be shared shortly'
    ]).catch(e => console.error('[WHATSAPP] Invite send failed:', e.message));
}

/**
 * `calendarFile: false` when the advisor's Google invite was moved. `replacesInvite: true` when it could not be
 * (the client's old Google entry is stale), so the email tells them to use the attached file instead.
 */
async function sendReschedule(clientEmail, clientName, clientPhone, newStartTime, roomLink, meetingUid, salesperson, { calendarFile = true, replacesInvite = false, projectName = null } = {}) {
    const start = new Date(newStartTime);
    const end = new Date(start.getTime() + 3600000);
    const dateStr = formatDateTime(start);
    const endStr = formatDateTime(end);
    const uid = meetingUid || ('meet-' + Date.now());

    const html = buildEmailHtml({
        headerColor: '#3a6186',
        headerBackground: 'linear-gradient(135deg, #284663 0%, #3a6186 55%, #5582ab 100%)',
        badgeBg: '#eef3f8',
        badgeColor: '#3a6186',
        headerLabel: 'Meeting Rescheduled',
        clientName,
        projectName,
        advisorName: salesperson && salesperson.name,
        dateStr,
        endStr,
        roomLink,
        bodyText: 'Your meeting has been rescheduled. Please find the updated details below and add the new calendar invite to your schedule.',
        noteText: !calendarFile
            ? 'Your calendar invitation has been updated to the new time.'
            : replacesInvite
                ? 'We could not update your earlier calendar invitation. Please delete the old entry from your calendar and open the attached file (.ics) to add the new time.'
                : 'A new calendar file (.ics) is attached — open it to update this meeting in your calendar.'
    });

    const attachment = icsAttachment(
        'REQUEST', 1, uid, start, end,
        EVENT_TITLE + ' (Rescheduled)',
        roomLink ? 'Join your meeting: ' + roomLink : 'Your host will share the meeting link shortly.',
        clientEmail, clientName, salesperson
    );

    await sendEmail(clientEmail, 'Your meeting has been rescheduled — AUUM', html, calendarFile ? [attachment] : [], salesperson && salesperson.email);

    sendWhatsAppTemplate(clientPhone, 'mandake-group_reschedule_v2', [
        safeName(clientName),
        dateStr,
        roomLink || 'Link will be shared shortly'
    ]).catch(e => console.error('[WHATSAPP] Reschedule send failed:', e.message));
}

async function sendCancellation(clientEmail, clientName, clientPhone, startTime, meetingUid, salesperson, { calendarFile = true, replacesInvite = false, projectName = null } = {}) {
    const start = startTime ? new Date(startTime) : new Date();
    const end = new Date(start.getTime() + 3600000);
    const uid = meetingUid || ('meet-' + Date.now());

    const html = buildEmailHtml({
        headerColor: '#b94040',
        headerBackground: 'linear-gradient(135deg, #942e2e 0%, #b94040 55%, #d15b5b 100%)',
        badgeBg: '#fdf0f0',
        badgeColor: '#b94040',
        headerLabel: 'Meeting Cancelled',
        clientName,
        projectName,
        advisorName: salesperson && salesperson.name,
        bodyText: 'We regret to inform you that your scheduled meeting has been <strong>cancelled</strong>.',
        showAction: false,
        noteText: 'Please contact us to reschedule at your convenience. We apologise for any inconvenience caused.'
            + (replacesInvite ? '<br><br>Please also delete this meeting from your calendar; we could not remove the invitation automatically.' : '')
    });

    const attachment = icsAttachment('CANCEL', 2, uid, start, end, EVENT_TITLE, 'This meeting has been cancelled.', clientEmail, clientName, salesperson);

    await sendEmail(clientEmail, 'Your meeting has been cancelled — AUUM', html, calendarFile ? [attachment] : [], salesperson && salesperson.email);

    sendWhatsAppTemplate(clientPhone, 'mandake-group_cancel_v2', [
        safeName(clientName)
    ]).catch(e => console.error('[WHATSAPP] Cancel send failed:', e.message));
}

module.exports = { sendInvite, sendReschedule, sendCancellation, buildEmailHtml, formatDateTime };
