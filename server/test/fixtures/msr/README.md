# MotorsportReg answers (phase 11)

Made-up answers in the shape MotorsportReg's REST API sends (`application/vnd.pukkasoft+json`,
everything under a `response` key), for the client and import tests. The names, ids and cars are
invented. The field names follow MSR's API documentation and what rm 2 read (`lib/msr.js`); they
have not yet been checked against a live answer, so compare them with a real, scrubbed answer
when a club with an MSR login tries the integration, and update these files if they differ.
