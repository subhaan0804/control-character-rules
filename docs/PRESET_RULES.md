# Preset Rule Templates - Ready-to-Use Configurations

## Why Presets Matter

**User research finding**: 90% of users won't create rules without examples. Ship with presets and adoption jumps 3-5x.

---

## PRESET 1: GitHub/CodeReview Safe Mode

**For**: github.com, gitlab.com, bitbucket.org, gist.github.com

**What It Solves**:
- Stack traces with embedded control chars break code block formatting
- Build logs pasted into issues show garbled text
- PR comments with terminal output become unreadable

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| Strip Control Chars | `[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]` | Regex | `` (empty) | ✓ |
| Preserve Newlines | (keep `\x09` tab, `\x0A` LF, `\x0D` CR) | - | - | ✓ |

**Example Before/After**:
```
BEFORE (unreadable):
java.lang.NullPointerException at line 42[SOH char]error[STX char]stack trace

AFTER (clean):
java.lang.NullPointerException at line 42error stack trace
```

**Estimated Users**: 500K+ developers daily

---

## PRESET 2: Slack Terminal Output Cleaner

**For**: slack.com, slack-workplace-domains.com

**What It Solves**:
- Terminal output pasted shows as boxes/garbage
- AWS CLI commands have hidden escape sequences
- Server logs with embedded control chars are unreadable

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| Remove All Control | `[\x00-\x1F\x7F]` | Regex | `` (empty) | ✓ |
| Preserve Newlines | (except `\x0A`, `\x0D`, `\x09`) | - | - | ✓ |

**Example Before/After**:
```
BEFORE (looks broken in Slack):
$ aws s3 ls [BEL]\x07 my-bucket [SOH]\x01 files

AFTER (clean and readable):
$ aws s3 ls my-bucket files
```

**Estimated Users**: 1M+ technical teams

---

## PRESET 3: Enterprise ERP/Legacy System Cleaner

**For**: sapfiorilaunchpad.com, oracle.com, erp-domains, legacy-system-portals

**What It Solves**:
- SAP/Oracle exports contain EDI field delimiters (\x01, \x02, \x03, \x04)
- Fixed-format data from mainframes shows corrupted
- Banking/Finance data displays with embedded garbage chars

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| EDI Delimiter SOH | `\x01` | Unicode | `\|` (pipe) | ✓ |
| EDI Delimiter STX | `\x02` | Unicode | `\|` (pipe) | ✓ |
| EDI Delimiter ETX | `\x03` | Unicode | `\|` (pipe) | ✓ |
| EDI Delimiter EOT | `\x04` | Unicode | `\|` (pipe) | ✓ |
| Null Bytes | `\x00` | Unicode | `` (empty) | ✓ |

**Example Before/After**:
```
BEFORE (corrupted display):
Order ID[SOH]12345[STX]Customer[ETX]ABC Corp[EOT]Qty:100

AFTER (readable):
Order ID|12345|Customer|ABC Corp|Qty:100
```

**Estimated Users**: 1M+ finance/supply chain/banking workers

---

## PRESET 4: Email Client Safe Mode

**For**: mail.google.com, outlook.live.com, mail.office365.com

**What It Solves**:
- Forwarded emails from legacy systems have embedded control chars
- Email body text displays with weird formatting/overlaps
- SAP/Oracle automated emails appear corrupted

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| All Control Chars | `[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]` | Regex | ` ` (space) | ✓ |
| Preserve Tabs/Newlines | (except `\x09`, `\x0A`, `\x0D`) | - | - | ✓ |

**Example Before/After**:
```
BEFORE (overlapping, hard to read):
Invoice:[SOH]INV-12345[STX]Amount: $5000[ETX]Date:[EOT]2026-05-11

AFTER (clean):
Invoice: INV-12345 Amount: $5000 Date: 2026-05-11
```

**Estimated Users**: 100K+ corporate email users

---

## PRESET 5: AWS/Cloud Logs Cleaner

**For**: console.aws.amazon.com, cloudwatch.*, datadog.com, newrelic.com, splunk.*

**What It Solves**:
- CloudWatch logs from Docker containers have embedded chars
- Lambda logs with control sequences are unreadable
- Legacy system logs indexed in Datadog can't be searched

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| ANSI Escape Sequences | `\x1B\[[0-9;]*m` | Regex | `` (empty) | ✓ |
| Control Chars | `[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]` | Regex | `` (empty) | ✓ |
| Null Bytes | `\x00` | Unicode | `` (empty) | ✓ |

**Example Before/After**:
```
BEFORE (broken in logs):
[SOH]ERROR: Connection failed[STX] at 2026-05-11[ETX]

AFTER (searchable and readable):
ERROR: Connection failed at 2026-05-11
```

**Estimated Users**: 400K+ DevOps/SRE daily

---

## PRESET 6: Database Query Tools Cleaner

**For**: pgadmin.*, dbeaver.cloud, mysql.*, oracle.*, adminer.*

**What It Solves**:
- Query results from legacy data contain control chars
- COBOL-style fixed-format data displays corrupted
- Multi-byte character systems have combining mark issues

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| Null Bytes | `\x00` | Unicode | `` (empty) | ✓ |
| SOH/STX/ETX | `[\x01\x02\x03\x04]` | Unicode | ` ` (space) | ✓ |
| Other Control Chars | `[\x05-\x08\x0B\x0C\x0E-\x1F\x7F]` | Regex | `` (empty) | ✓ |

**Example Before/After**:
```
BEFORE (query results broken):
employee_id[SOH]10001[STX]name[ETX]John Smith[EOT]

AFTER (data readable):
employee_id 10001 name John Smith
```

**Estimated Users**: 150K+ DBAs/Developers

---

## PRESET 7: PDF/Document Generation Blocker

**For**: Any site running html-to-image, wkhtmltopdf, or export-to-PDF features

**What It Solves**:
- Data with control chars breaks PDF export
- Screenshot generation fails silently
- Documents render with corruption

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| All Control Chars | `[\x00-\x1F\x7F]` | Regex | `` (empty) | ✓ |
| Preserve Newlines | (except `\x0A`, `\x0D`, `\x09`) | - | - | ✓ |

**Estimated Users**: 50K+ daily (data workers using export features)

---

## PRESET 8: JIRA/Issue Tracker Mode

**For**: jira.*, atlassian.net, github.com/issues, gitlab.com/issues

**What It Solves**:
- Stack traces pasted into bug reports have control chars
- Error messages from log files become unreadable
- Code snippets in issue descriptions break formatting

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| Strip Control Chars | `[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]` | Regex | `` (empty) | ✓ |
| Preserve Newlines | (keep `\x09`, `\x0A`, `\x0D`) | - | - | ✓ |

**Estimated Users**: 300K+ QA/engineering teams

---

## PRESET 9: Financial Data Cleaner

**For**: excel.officeapps.live.com, sheets.google.com, quickbooks.*, xero.*, workday.*

**What It Solves**:
- Accounting data pasted from legacy systems has EDI delimiters
- CSV imports display with embedded control chars
- Balance sheets show corrupted numbers

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| EOT (field separator) | `\x04` | Unicode | `,` (comma) | ✓ |
| STX | `\x02` | Unicode | `` (empty) | ✓ |
| Other Control Chars | `[\x00-\x01\x03\x05-\x08\x0B\x0C\x0E-\x1F\x7F]` | Regex | `` (empty) | ✓ |

**Example Before/After**:
```
BEFORE (data entry broken):
Invoice|Amount[STX]5000[ETX]|Date[EOT]2026-05-11

AFTER (data entry works):
Invoice,Amount 5000 ,Date 2026-05-11
```

**Estimated Users**: 200K+ finance/accounting workers

---

## PRESET 10: REST API Debugging Mode

**For**: *.restclient.com, insomnia.rest (web), postman.com, localhost:* ports

**What It Solves**:
- Legacy API responses contain embedded control chars in JSON
- Response body is unreadable in dev tools
- Can't parse JSON due to invalid characters

**Rules**:

| Rule | Pattern | Mode | Replace | Enabled |
|------|---------|------|---------|---------|
| All Control Chars | `[\x00-\x1F\x7F]` | Regex | `` (empty) | ✓ |
| Preserve Newlines | (except `\x0A`, `\x0D`, `\x09`) | - | - | ✓ |

**Estimated Users**: 300K+ API developers

---

## Implementation Roadmap

### Phase 1: Ship with All 10 Presets
```
- Bundle as disabled by default (user chooses)
- Show "Get Started" modal with preset suggestions
- One-click enable per platform
- Show example before/after
```

### Phase 2: Smart Preset Activation
```
- Detect current domain
- Auto-suggest relevant preset
- Ask user permission to enable
- Remember preference per domain
```

### Phase 3: Marketplace
```
- Let users share custom presets
- Community-voted presets
- Version management for popular presets
- Rating system
```

---

## UI/UX Suggestion for Presets

```
┌─────────────────────────────────────┐
│ CharRules - Suggested Presets       │
├─────────────────────────────────────┤
│                                     │
│ ✓ GitHub/CodeReview Safe Mode      │
│   Clean control chars in code blocks│
│                                     │
│ ☐ Slack Terminal Output Cleaner    │
│   Remove garbage from pasted output │
│                                     │
│ ☐ Enterprise Legacy System Cleaner │
│   Convert EDI delimiters to readable│
│                                     │
│ ☐ Email Client Safe Mode           │
│   Fix corrupted forwarded emails    │
│                                     │
│ [Enable All] [Learn More] [Skip]   │
└─────────────────────────────────────┘
```

