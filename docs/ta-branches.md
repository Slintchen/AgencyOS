# Triangle Agency companies

**English** | [简体中文](ta-branches.zh-CN.md)

Open Triangle Agency from the hall, choose a company, then enter its workbench from the company website. The original corporate homepage is also available as a personal home theme.

Signed-in users can found a branch unless the site explicitly restricts the module to platform GMs. The founder manages the company and shares its reusable invitation code privately. Each employee has a separate character, progression, document access and mission history in each company. Managers can edit their own site, preview the cover and text, run missions and settle reports. The role confers no administrative rights on the platform or other branches. Headquarters keeps the existing mission grant flow. Branch missions have no host transfer. Membership removal, invitation rotation and full branch export are not included yet.

## Start the story on day one

A manager can publish a welcome announcement before inviting anyone. Later hires see the company archive and acknowledge important notices. Mail goes only to the recipients selected at send time. Contacts, counts, notifications and acknowledgements stay within the company even before the first mission.

With `ta.company-comms-v1`, send `X-TA-Branch` on `/mail`, `/announcements`, `/notifications` and their subpaths. Use Socket.IO `auth.taBranchId` for notifications. Omission selects headquarters and null opts out. Reconnect and fetch pending items on a company switch. Legacy correspondence, receipts and notifications migrate to headquarters.

## Upgrade

Stop old writers, record counts, and back up MongoDB and associated files before starting the new service. Never mix old and new writers during migration. On startup, unassigned characters, missions and media are assigned to `hq` in place. IDs and links to reports and messages are preserved. Unique indexes on `(branchId, ownerId)` and `(branchId, code)` replace the old single-field constraints. Existing players missing a headquarters card are recovered once. Subsequent registrations require an invitation. Verify `X-Agency-TA-Ready`, then compare headquarters cards, portraits, rewards and missions with the previous installation. Before rollback preserve newer data and restore the matching pre-upgrade backup and software together. Different branches can reuse an owner or mission code, which older servers cannot represent.

## Clients

Check `ta.branches-v1`. Paths are relative to `/api/v1`. `GET /ta/branches` lists accessible companies. `POST /ta/branches` accepts `{name}`. `POST /ta/branches/join` accepts `{invite}` and preserves existing cards. `GET /ta/branches/{id}` returns the site and includes the code only for managers. Managers can `PUT` `{name,version,site}` to that path. Reload on 409. Use null for a default site. Covers are PNG, JPEG or WebP data URLs of at most 720000 characters.

Send `X-TA-Branch` on TA business requests including media. Omission selects headquarters. Use `manager` for local authority and clear cached views on account or branch changes. Only admitted mission rooms receive `mission:updated`. Refresh lists through REST. Legacy offline snapshots cover headquarters only.
