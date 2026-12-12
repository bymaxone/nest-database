# Security Policy

`@bymax-one/nest-database` is designed to hold an application's database credentials, build its connection pools and expose a read-only administration surface over server statistics. Downstream applications will rely on it for the boundary between their data and their operators. We take vulnerability reports seriously and triage them ahead of feature work.

> [!NOTE]
> The library is at the **specification stage**: there is no published version yet. Until the first release, a report is a report against the design in [docs/technical_specification.md](docs/technical_specification.md), and it is just as welcome.

## Supported versions

No version has been published. Once the first one is, only the most recent minor receives security fixes.

| Version               | Status                                           |
| --------------------- | ------------------------------------------------ |
| Latest minor          | ✅ Will receive security fixes once published    |
| Any earlier minor     | ❌ Not supported — update                        |
| Specification (today) | 📝 Design flaws are accepted as security reports |

## Reporting a vulnerability

**Do not report security issues through public GitHub Issues or pull requests.** Public reports give attackers a window between disclosure and patch deployment.

Use GitHub **Private Vulnerability Reporting**, which is enabled on this repository:

➡️ [Open a private security advisory](https://github.com/bymaxone/nest-database/security/advisories/new)

If you cannot use the GitHub form (e.g., you do not have an account), email **support@bymax.one** with `[security] @bymax-one/nest-database` in the subject line.

### What to include

A useful report contains:

- A clear description of the vulnerability and its impact (CIA triad — confidentiality, integrity, availability)
- Step-by-step reproduction against the latest release, or the section of the specification the flaw is in
- The affected subpath (`./`, `./admin`, `./observability`, `./postgres`, `./testing`, `./shared`)
- The database engine and its version, the driver version, and whether a connection pooler sits in between
- A suggested fix or mitigation, if you have one
- Whether you would like to be credited in the published advisory (and how — name, handle, affiliation)

### Response timeline

| Phase                                   | Target                                |
| --------------------------------------- | ------------------------------------- |
| Acknowledgement of receipt              | within **72 hours**                   |
| Initial assessment and severity rating  | within **7 days**                     |
| Coordinated fix for **Critical / High** | within **90 days** of acknowledgement |
| Coordinated fix for **Medium / Low**    | best effort, tracked in advisory      |

We follow [coordinated vulnerability disclosure](https://en.wikipedia.org/wiki/Coordinated_vulnerability_disclosure) and publish the advisory only after a fixed version is on npm, unless active exploitation forces an earlier publication.

Reporters are credited in the GitHub Security Advisory and CHANGELOG entry unless they request anonymity.

## In-scope vulnerabilities

The following classes are explicitly in scope:

- **Injection through the admin surface** — any caller-supplied value that reaches statement or command text, an identifier, or a sort expression
- **Write through the read-only surface** — any path by which `./admin` changes data, a setting, a session or the server's statistics
- **Credential disclosure** — a connection string, password, user name, host or TLS key in a result, an error response, an event field, a metric or a health detail
- **Data disclosure through statement text** — a literal value returned in an operation text (a text the constant check should have withheld), a bypass of the length cap or of the sensitive-pattern withholding
- **Address disclosure** — an unmasked client address in any admin result
- **Unbounded reads** — a read without a row limit or a server-side time limit, a bypass of `maxLimit`, or a read that can hold a connection past its deadline
- **Pool starvation** — an admin read that takes a connection from the application pool, or a way to open more admin connections than configured
- **Outage misclassification with security impact** — an authentication or permission failure reported as a transient outage, or driver text leaking into a response
- **Metric cardinality abuse** — a label drawn from caller-controlled or open-ended input
- **Adapter contract gaps** — a guarantee an adapter can break that the core does not re-apply
- **Supply-chain integrity** — compromised dependency, malicious typosquat, tampered release artifact

## Out of scope

These are not vulnerabilities in `@bymax-one/nest-database` itself:

- **A missing guard on the application's admin controller.** The library ships a service and no route; authorization is the application's, and the documentation says so
- Misconfigurations in the **consuming application** (an over-privileged monitoring role, TLS verification switched off by the application, credentials in a public repository)
- Values the application concatenates into its own SQL instead of binding them, which the server then records as part of a statement
- Issues in optional peer dependencies (the database drivers, `@prometheus-io/client`) when the upstream maintainer has already accepted them or when the dependency is not exercised by the library
- Vulnerabilities of the database server itself
- Denial of service through legitimate authenticated load on the application's own routes
- Theoretical attacks without a practical demonstration
- Attacks that need code already running in the process (see [Threat model: same-process code](#threat-model-same-process-code))

## Threat model: same-process code

Code that runs in the same process as the library (your application, its dependencies, an adapter you wrote or installed) is trusted, as it is in Node itself. It holds the native pool handle, can read the options it was given and can run any statement the application's role may run. The bounds of `./admin` protect against its **callers**, not against code in the process. An adapter runs in the process too: the core re-applies the row limit, the text cap, the address masking and the deadline to whatever an adapter returns, as hardening against a defective adapter, not as a boundary against a hostile one.

## Security best practices for consumers

- Mount `DatabaseAdminService` only behind a platform-administrator guard, never a tenant-level one: its reads describe the whole database
- Give the admin pool a dedicated monitoring role with no privilege on application schemas (the PostgreSQL recipe is in [section 17 of the specification](docs/technical_specification.md#17-setup-guide-postgresql))
- Configure TLS through the adapter's `ssl` option and keep certificate verification on
- Treat the raw `error` of an event as sensitive: log it, never return it
- Bind values as parameters in your own queries: a statement recorded with a literal is returned without its text, and a value written into an identifier or an alias is not a literal to any parser

The full threat analysis is [section 13 of the specification](docs/technical_specification.md#13-security-model-and-threat-analysis).

Once the package is published: pin it to an exact version in production, verify the publish provenance (`npm audit signatures`), and subscribe to the repository's security advisories.

## Acknowledgements

We are grateful to the security community and to every reporter who takes the time to investigate and disclose responsibly.
