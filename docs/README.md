# Documentation

| Document                                                     | What it is                                                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [technical_specification.md](./technical_specification.md)   | The authoritative design: public API per subpath, the adapter contract, the exact SQL of every admin read, bounds, errors, security, testing |
| [plans/nest-database-plan.md](./plans/nest-database-plan.md) | The roadmap of the first version: phases, their order and what each must deliver                                                             |
| [tasks/README.md](./tasks/README.md)                         | The tasks of every phase: catalogue, ownership of public names, one file per phase                                                           |
| [AUTOPILOT.md](./AUTOPILOT.md)                               | The parameters of the autonomous run of the roadmap: preconditions, model policy, gates, review and merge policy                             |

## Where to start

| If you want to…                                    | Read                                                                                                                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🧭 Understand what the library is and is not       | [§1 Vision](./technical_specification.md#1-vision-and-value-proposition), [§20 What is NOT in the package](./technical_specification.md#20-what-is-not-in-the-package) |
| ⚙️ See the options and the main service            | [§4](./technical_specification.md#4-configuration-api), [§5](./technical_specification.md#5-main-service--databaseservice)                                             |
| 🔌 Write or review an adapter                      | [§6 The adapter contract](./technical_specification.md#6-the-adapter-contract), [§16 Writing a new adapter](./technical_specification.md#16-writing-a-new-adapter)     |
| 🧑‍💼 Build a dashboard on the admin reads            | [§10 The `./admin` subpath](./technical_specification.md#10-the-admin-subpath), [§12 Error codes](./technical_specification.md#12-error-code-catalog)                  |
| 🐘 Set up PostgreSQL for the admin reads           | [§17 Setup guide](./technical_specification.md#17-setup-guide-postgresql)                                                                                              |
| 🔐 Review the security model                       | [§13](./technical_specification.md#13-security-model-and-threat-analysis)                                                                                              |
| 🗓️ See how MongoDB and MySQL map onto the contract | [§15](./technical_specification.md#15-planned-adapters--the-contract-validated-against-mongodb-and-mysql)                                                              |
| ❓ Decide what is still open                       | [§25](./technical_specification.md#25-open-questions-and-decisions-for-the-owner)                                                                                      |
