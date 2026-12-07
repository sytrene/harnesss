# Agent Note: Web Apps authorization stays in the site session

Status: implemented

English | [中文](2026-12-07-web-apps-authorization-session.zh.md)

## Problem

The workspace opened Google authorization in the system browser because Google rejects embedded user agents. The WebContentsView runs each site in its own persistent partition, and the system browser has no copy of that partition's cookies. Clerk signs the OAuth request into a client that the callback recognizes by its `__client` cookie. Without that cookie the callback reports `authorization_invalid` and the frontend API answers "Unauthorized request". Completing the flow in the system browser also left the embedded site signed out.

## Decision

Authorization stays in the site's browsing context. Google navigation runs in the site view, and site popups open as sandboxed app windows that inherit the site partition and opener. The callback reaches the same Clerk client and cookies that started authorization, and the site's own callback completes the sign-in. The workspace no longer shows the separate-context notice.

## Alternatives considered

**Import system-browser cookies.** Importing would need per-browser profile decryption, and Chromium can hold the profile lock.

**Use a loopback callback and exchange a ticket.** The site must opt into a custom redirect URL, while this fix works with its current Clerk configuration.

**Change the user agent only.** A Chrome user agent makes Google accept the flow but does not restore the missing Clerk client.

## Consequences

The view leaves the site during a same-tab authorization and returns through the site's callback; cancellation ends on the provider page. Google receives Electron's Chromium user agent and continues to accept it. Popups keep the site partition, the opener, and the existing eight-window limit. The toolbar's open-in-browser action remains a separate context without shared cookies.

## Verification

Unit tests cover the allowed Google popup sharing the site session, the allowed main-frame authorization navigation, and the retained non-Google popup path. A live Clerk sign-in through the installed application remains the release check.
