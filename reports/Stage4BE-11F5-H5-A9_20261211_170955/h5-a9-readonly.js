var dbName = "forestos";
var d = db.getSiblingDB(dbName);
var memberships = d.getCollection("organizationmemberships");
var audits = d.getCollection("organizationaudits");

function norm(v) {
  if (v === null || v === undefined) return "";
  return String(v).toLowerCase();
}
function fingerprint(v) {
  var s = norm(v);
  if (!s) return "MISSING";
  // Stable, non-reversible display token for within-report grouping only.
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return "FP-" + (h >>> 0).toString(16).padStart(8, "0");
}
function dateMs(v) {
  var n = (v instanceof Date) ? v.getTime() : Date.parse(v);
  return isNaN(n) ? null : n;
}
function emit(s) { print(s); }

var mem = memberships.find({}, {
  _id: 1, organizationId: 1, userId: 1, role: 1, status: 1, createdAt: 1
}).toArray();

var ev = audits.find({ action: "membership_added" }, {
  _id: 1, organizationId: 1, action: 1, createdAt: 1, details: 1
}).toArray();

var usedAudit = {};
var matchedByMembershipId = 0;
var matchedByUserRoleOrg = 0;
var unmatchedMemberships = 0;
var unmatchedAuditEvents = 0;
var ambiguous = 0;
var exactUserRoleOrg = 0;
var timestampWithin2s = 0;
var timestampOutside2s = 0;
var missingTimestamp = 0;
var conflicts = 0;

emit("DATABASE: " + dbName);
emit("MODE: READ ONLY");
emit("MEMBERSHIP DOCUMENTS: " + mem.length);
emit("MEMBERSHIP-ADDED AUDIT EVENTS: " + ev.length);
emit("");
emit("PER-MEMBERSHIP CORRELATION (MASKED):");

mem.forEach(function(m, idx) {
  var org = norm(m.organizationId);
  var user = norm(m.userId);
  var role = norm(m.role);
  var mid = norm(m._id);
  var candidatesById = [];
  var candidatesByComposite = [];

  ev.forEach(function(a, ai) {
    var det = a.details || {};
    var sameOrg = norm(a.organizationId) === org;
    var sameMid = norm(det.membershipId) === mid;
    var sameUserRoleOrg = sameOrg &&
      norm(det.userId) === user &&
      norm(det.role) === role;

    if (sameOrg && sameMid) candidatesById.push({ a: a, ai: ai });
    if (sameUserRoleOrg) candidatesByComposite.push({ a: a, ai: ai });
  });

  var chosen = null;
  var method = "NONE";
  if (candidatesById.length === 1) {
    chosen = candidatesById[0]; method = "MEMBERSHIP_ID";
    matchedByMembershipId++;
  } else if (candidatesById.length > 1) {
    ambiguous++;
  } else if (candidatesByComposite.length === 1) {
    chosen = candidatesByComposite[0]; method = "ORG_USER_ROLE";
    matchedByUserRoleOrg++;
  } else if (candidatesByComposite.length > 1) {
    ambiguous++;
  }

  if (chosen) {
    usedAudit[chosen.ai] = true;
    var auditUser = norm((chosen.a.details || {}).userId);
    var auditRole = norm((chosen.a.details || {}).role);
    var auditOrg = norm(chosen.a.organizationId);
    if (auditUser === user && auditRole === role && auditOrg === org) exactUserRoleOrg++;

    var mt = dateMs(m.createdAt);
    var at = dateMs(chosen.a.createdAt);
    var delta = (mt === null || at === null) ? null : Math.abs(mt - at);
    if (delta === null) missingTimestamp++;
    else if (delta <= 2000) timestampWithin2s++;
    else timestampOutside2s++;

    var status = "MATCH";
    if (auditOrg !== org || auditUser !== user || auditRole !== role) {
      status = "FIELD_CONFLICT"; conflicts++;
    }
    emit("membership#" + (idx + 1) +
      " | user=" + fingerprint(user) +
      " | org=" + fingerprint(org) +
      " | role=" + (role || "MISSING") +
      " | audit=" + method +
      " | result=" + status +
      " | timestampDeltaMs=" + (delta === null ? "UNKNOWN" : delta));
  } else {
    unmatchedMemberships++;
    emit("membership#" + (idx + 1) +
      " | user=" + fingerprint(user) +
      " | org=" + fingerprint(org) +
      " | role=" + (role || "MISSING") +
      " | audit=NONE" +
      " | result=" + (ambiguous ? "UNMATCHED_OR_AMBIGUOUS" : "UNMATCHED"));
  }
});

for (var j = 0; j < ev.length; j++) {
  if (!usedAudit[j]) unmatchedAuditEvents++;
}

emit("");
emit("SUMMARY:");
emit("Matched by membershipId: " + matchedByMembershipId);
emit("Matched by organization+user+role fallback: " + matchedByUserRoleOrg);
emit("Unmatched membership documents: " + unmatchedMemberships);
emit("Unmatched membership audit events: " + unmatchedAuditEvents);
emit("Ambiguous match sets: " + ambiguous);
emit("Matches with exact org/user/role agreement: " + exactUserRoleOrg);
emit("Timestamp delta <= 2000 ms: " + timestampWithin2s);
emit("Timestamp delta > 2000 ms: " + timestampOutside2s);
emit("Missing/unparseable timestamps: " + missingTimestamp);
emit("Matched field conflicts: " + conflicts);
emit("");
emit("INTERPRETATION:");
if (conflicts > 0 || ambiguous > 0) {
  emit("HOLD: conflicts or ambiguous correlations require manual evidence review.");
} else if (unmatchedMemberships > 0 || unmatchedAuditEvents > 0) {
  emit("REVIEW: one or more records lack a one-to-one audit correlation.");
} else {
  emit("CORRELATION CHECK PASSED: all membership and membership-added audit records paired.");
}
emit("No database writes were performed.");