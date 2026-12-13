#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A5: ORPHAN MEMBERSHIP ATTRIBUTION AUDIT ==========" -ForegroundColor Cyan

$RepoRoot = (Get-Location).Path
$EnvFile = Join-Path $RepoRoot "apps\api\.env"
$MongoShell = Join-Path $env:LOCALAPPDATA "Programs\mongosh\mongosh.exe"

if (-not (Test-Path -LiteralPath $EnvFile)) { throw "API .env file not found: $EnvFile" }
if (-not (Test-Path -LiteralPath $MongoShell)) { throw "mongosh.exe not found: $MongoShell" }

$UriLine = Get-Content -LiteralPath $EnvFile |
    Where-Object { $_ -match '^\s*MONGODB_URI\s*=' } |
    Select-Object -First 1
if (-not $UriLine) { throw "MONGODB_URI was not found in apps\api\.env" }

$MongoUri = ($UriLine -replace '^\s*MONGODB_URI\s*=', '').Trim()
$MongoUri = $MongoUri.Trim('"').Trim("'")
if ([string]::IsNullOrWhiteSpace($MongoUri)) { throw "MONGODB_URI is empty." }

$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A5_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a5_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "orphan-membership-attribution-audit.txt"

$Js = @'
const names = db.getCollectionNames();
function exists(name) { return names.includes(name); }
function normalize(value) {
  try { return value === null || value === undefined ? null : value.toString(); }
  catch (e) { return null; }
}
function fingerprint(value) {
  // Stable, non-reversible short fingerprint for grouping only; never output raw userId.
  const text = normalize(value);
  if (!text) return "NO_REFERENCE";
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return "USER_REF_" + (hash >>> 0).toString(16).padStart(8, "0");
}

print("DATABASE: " + db.getName());
print("MODE: READ ONLY; USER REFERENCES MASKED");
print("");

const required = ["organizationmemberships", "users", "organizations"];
const missing = required.filter(n => !exists(n));
if (missing.length) {
  print("REQUIRED COLLECTIONS MISSING: " + missing.join(", "));
} else {
  const userIds = new Set(
    db.users.find({}, { _id: 1 }).toArray().map(doc => normalize(doc._id))
  );
  const orgMap = new Map(
    db.organizations.find({}, { _id: 1, name: 1, slug: 1 }).toArray()
      .map(doc => [normalize(doc._id), { name: doc.name || "(no name)", slug: doc.slug || "(no slug)" }])
  );

  const memberships = db.organizationmemberships.find(
    {},
    { _id: 1, userId: 1, organizationId: 1, role: 1, status: 1 }
  ).toArray();

  const rows = memberships.map(doc => {
    const userRef = normalize(doc.userId);
    const orgRef = normalize(doc.organizationId);
    const userExists = userIds.has(userRef);
    const org = orgMap.get(orgRef);
    return {
      membershipFingerprint: fingerprint(doc._id),
      userFingerprint: fingerprint(doc.userId),
      userReferenceType: doc.userId === null ? "null" : typeof doc.userId,
      userMatch: userExists ? "MATCHED" : "UNMATCHED",
      organization: org ? (org.name + " [" + org.slug + "]") : "UNMATCHED ORGANIZATION",
      role: doc.role || "(missing)",
      status: doc.status || "(missing)"
    };
  });

  print("MEMBERSHIP ATTRIBUTION (no raw user IDs or membership IDs):");
  for (const row of rows) {
    print(
      row.membershipFingerprint +
      " | " + row.userFingerprint +
      " | userType=" + row.userReferenceType +
      " | " + row.userMatch +
      " | organization=" + row.organization +
      " | role=" + row.role +
      " | status=" + row.status
    );
  }

  print("");
  print("SUMMARY:");
  print("Total memberships: " + rows.length);
  print("Matched user references: " + rows.filter(r => r.userMatch === "MATCHED").length);
  print("Unmatched user references: " + rows.filter(r => r.userMatch === "UNMATCHED").length);
  print("Distinct unmatched user fingerprints: " +
    new Set(rows.filter(r => r.userMatch === "UNMATCHED").map(r => r.userFingerprint)).size);
  print("Memberships grouped by organization and user-match status:");
  const summary = {};
  for (const row of rows) {
    const key = row.organization + " | " + row.userMatch;
    summary[key] = (summary[key] || 0) + 1;
  }
  for (const key of Object.keys(summary).sort()) print("  " + key + " | " + summary[key]);
}
print("");
print("AUDIT COMPLETE. Raw user IDs, membership IDs, email addresses and credentials were not output.");
print("Organization name/slug, role and membership status are shown to support attribution.");
print("No database writes were performed.");
'@

try {
    [System.IO.File]::WriteAllText($JsPath, $Js, (New-Object System.Text.UTF8Encoding($false)))
    $Output = & $MongoShell $MongoUri --quiet $JsPath 2>&1
    $ExitCode = $LASTEXITCODE
    if ($ExitCode -ne 0) {
        throw "mongosh exited with code $ExitCode. Output: $($Output -join [Environment]::NewLine)"
    }

    $SafeOutput = @($Output | ForEach-Object { [string]$_ })
    $SafeOutput | Set-Content -LiteralPath $ReportPath -Encoding UTF8

    Write-Host "`n--- ORPHAN MEMBERSHIP ATTRIBUTION OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only audit only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}
