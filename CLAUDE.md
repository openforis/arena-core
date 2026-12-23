# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Arena Core is a TypeScript library that provides core type definitions and utilities for the Arena survey data collection platform. It's published as `@openforis/arena-core` to GitHub Packages and contains type definitions, validation logic, expression evaluation, and data manipulation utilities used across the Arena ecosystem.

## Development Commands

### Building

```bash
yarn build          # Clean dist/, compile TypeScript to dist/ (CommonJS + .d.ts) and dist/esm/ (ES modules)
yarn build:watch    # Compile with watch mode
```

### Testing

```bash
yarn test           # Run all Jest tests
yarn test:coverage  # Run all Jest tests with coverage (fails below the thresholds in jest.config.ts)
jest path/to/test   # Run a single test file
```

### Linting & Formatting

```bash
yarn lint           # Run ESLint on all TypeScript files
yarn lint:fix       # Auto-fix ESLint issues
yarn format:check   # Check Prettier formatting of the whole repo (see .prettierignore)
yarn typecheck      # Type-check sources and test files (tsconfig.test.json)
```

PR CI (`.github/workflows/test.yml`) runs `install --immutable`, `lint`, `format:check`, `typecheck`, `build` and `test:coverage`; the Node.js version comes from `.nvmrc`. The tests also run in non-UTC time zones (`test-timezones` job); locally they run in UTC unless `TZ` is set (`jest.config.ts`).

**Note:** Pre-commit hooks automatically run `lint-staged`, which runs ESLint with `--fix` and Prettier on staged files. The hook is installed by the `postinstall` script (husky) on `yarn install`; `prepack` disables it in the packed `package.json` (pinst) and builds `dist/`.

## Code Architecture

### Core Domain Model

The codebase follows a hierarchical domain model centered around surveys and data collection:

1. **Survey** (`src/survey/`) - Defines the survey structure, including:
   - Node definitions (form fields/entities)
   - Categories and taxonomies (reference data)
   - Dependency graphs (for expressions and validations)
   - Cycles (time periods for data collection)
   - Security settings

2. **NodeDef** (`src/nodeDef/`) - Survey field/entity definitions with types:
   - Entity (container), Boolean, Code (categorical), Coordinate, Date, Decimal, Integer, Text, Time, Taxon, File
   - Layout elements: FormHeader
   - Stores metadata: labels, descriptions, validations, expressions (applicable, defaultValues, validations)
   - Each NodeDef type has specific props defined in `src/nodeDef/types/`

3. **Record** (`src/record/`) - Survey data instances containing:
   - Nodes (actual data values)
   - Owner information
   - Step (entry/cleansing/analysis)
   - Cycle
   - Validation results

4. **Node** (`src/node/`) - Individual data values in a record:
   - References a NodeDef (nodeDefUuid)
   - Contains value and metadata
   - Maintains hierarchy (parentUuid)
   - Can reference CategoryItems or Taxon data

### Key Subsystems

**Expression System** (`src/expression/`, `src/nodeDefExpressionEvaluator/`)

- Parses and evaluates JavaScript expressions used in surveys
- Supports applicable conditions, default values, validations, formulas
- Uses JSEP (JavaScript Expression Parser) with custom evaluators
- `NodeDefExpressionEvaluator` - validates expressions against survey structure
- `RecordExpressionEvaluator` - evaluates expressions with record data

**Validation System** (`src/validation/`)

- Field-level validators in `src/validation/fieldValidators/`
- Record-level validation via `RecordValidator`
- Validation results track severity (error/warning/info), field-specific errors
- Validations defined on NodeDefs, executed on Nodes

**Record Update Pipeline** (`src/record/recordNodesUpdater/`)

- `RecordNodesUpdater` - orchestrates updates to record nodes
- `RecordUpdater` - high-level update operations
- Handles cascade effects: applicability changes, default values, dependent calculations
- Returns `RecordUpdateResult` with modified nodes
- Record updates run on a draft of the record (`withRecordDraft`, `src/record/_records/recordDraft.ts`): a private copy whose nodes map and nodes index are copied at most once, when first modified, and then modified in place by every step, even with `sideEffect: false` (the node objects are still copied before being modified). Wrap new multi-step updates with it instead of copying the record at every step
- The dependents updaters (`recordNodeDependents*Updater.ts`) add the nodes they update to the `RecordUpdateResult` received; they don't create their own

**Authorization** (`src/auth/`)

- `Authorizer` - permission checks for users
- Auth groups (`AuthGroupName` in `src/auth/authGroup.ts`): systemAdmin, surveyManager, surveyAdmin, surveyEditor, dataAnalyst, dataCleanser, dataEditor, surveyGuest
- `permissionsByGroupName` maps each group to its default `Permission` set; `DEFAULT_AUTH_GROUPS` also assigns default `RecordStepPermission` (own/all) per record step
- Permissions for survey operations (view/edit), record operations (CRUD), user management

**Reference Data** (`src/category/`, `src/taxonomy/`)

- Categories: hierarchical code lists (CategoryLevel → CategoryItem)
- Taxonomies: scientific classification (Taxonomy → Taxon → VernacularName)
- Used by Code and Taxon NodeDef types

**Service Registry** (`src/registry/`)

- Singleton pattern for registering domain services
- Allows dependency injection of custom implementations
- Services extend `ArenaService` interface

**Job System** (`src/job/`)

- `JobBase<C, R>` is an abstract base class for asynchronous tasks with a status workflow: pending → running → (succeeded | failed | canceled)
- Subclasses override lifecycle hooks (`shouldExecute`, `onStart`, `execute`, `beforeSuccess`, `generateResult`, `beforeEnd`, `onEnd`), several of which run "in tx" (inside a transaction) per the class doc comment
- Jobs can be composed of `innerJobs` and emit throttled `ArenaJobEvent` progress notifications

**Other supporting modules** — smaller, mostly self-contained: `src/chain/` (processing chains and their node defs), `src/dataExport/` (flattening record data for export), `src/dataQuery/`, `src/extraProp/` (arbitrary extra properties on domain objects), `src/geo/` (points, SRS conversion via `src/srs/`), `src/language/` and `src/message/` (i18n labels/messages), `src/error/` (`SystemError`), `src/app/` (`AppInfo`).

### Common Patterns

**Factory Pattern**

- Most domain objects have Factory classes (e.g., `SurveyFactory`, `RecordFactory`, `NodeDefFactory`)
- Factories create objects with proper defaults and structure
- Located alongside their domain objects

**Service Pattern**

- Services provide business logic for domain objects
- Exported as interfaces (`ArenaRecordService`, `ArenaSurveyService`, `ArenaUserService`, `ArenaUserAuthTokenService`), the ones arena-server implements
- Can be registered in `ServiceRegistry` for custom implementations

**ArenaObject**

- Common interface for domain objects: `{ uuid, props, validation }`
- Most domain types extend or follow this pattern
- Props contain the actual data, uuid is the identifier

**Immutable updates and `ArenaMutationOptions`**

- Update functions return updated copies of the objects passed to them; `ArenaMutationOptions` (`{ sideEffect?: boolean }`, `src/utils/mutationOptions.ts`) lets the caller modify them in place instead (only for objects not shared, e.g. just created)
- Pass it as an options object (or as a field of a parameters object), never as a positional boolean

**Record getters** (`src/record/_records/recordGetters.ts`)

- Getters are plain curried functions with positional parameters, taking the record last: `Records.getParent(node)(record)`, `Records.getChildren(parentNode, childDefUuid)(record)`, `Records.getAncestor(node, ancestorDefUuid)(record)`; getters needing only the record take it directly (`Records.getRoot(record)`)
- No params objects or wrapper helpers (params copies, overloads): getters run for every ancestor in the record update loops, so keep them allocation-free where possible

**Type names**

- Every exported type (interface or type alias) starts with `Arena` (`ArenaSurvey`, `ArenaNodeDef`, `ArenaNodeDefEntity`, `ArenaSurveyProps`, ...), so consumers can import it without clashing with their own modules; record node types start with `ArenaRecordNode` (`ArenaRecordNodeMeta`, `ArenaRecordNodeValueCode`, ...); use `ArenaAnyNodeDef` for a node def of any type (instead of `ArenaNodeDef<NodeDefType>`)
- Use `ArenaUuid` (`src/common/uuid.ts`, an alias of `string`) for every field, parameter, return value, map key or collection item holding a UUID (`uuid`, `nodeDefUuid`, `parentUuid`, `{ [nodeDefUuid: ArenaUuid]: boolean }`, `Set<ArenaUuid>`, ...)
- Enums, classes and utility objects (`NodeDefType`, `JobBase`, `Surveys`, ...) keep their unprefixed names; utility objects are plural (`Surveys`, `NodeDefs`, `Records`, `RecordNodes`) and the record node ones start with `RecordNode` (`RecordNodes`, `RecordNodeValues`, `RecordNodeFactory`, ...)

**Utility Modules** (`src/utils/`)

- Arrays, Dates, Numbers, Objects, Strings, UUIDs, Promises, Queue
- `Dates` is built on dayjs (moment-compatible format tokens, `utc` and `customParseFormat` plugins): use it instead of importing a date library directly
- FileNames, FileProcessor, RetryProcessor
- Prefer using these over re-implementing common operations

## TypeScript Configuration

- **Strict mode enabled** - all strict checks are on (noImplicitAny, strictNullChecks, etc.)
- **Compiler:** TypeScript 7 (native) for `tsc` (build, typecheck), installed as the `@typescript/native` alias; the `typescript` package is an alias of `@typescript/typescript6` (TypeScript 6 API, `tsc6` binary) because ts-jest and typescript-eslint still need the TypeScript 6 JavaScript API (TypeScript 7.0 has none)
- **Target:** ES2020, **Module:** CommonJS
- **Output:** `dist/` with declaration files (.d.ts), plus an ES modules build in `dist/esm/` (`tsconfig.esm.json`, `module` field in package.json) used by bundlers for tree shaking
- `package.json` `sideEffects` lists the only modules with import-time side effects (jsep plugins registration, BigNumber config): keep it updated when adding module-level side effects
- **Excludes:** test files (`*.test.ts`, `src/**/tests/**`) from build

## Testing

- Uses Jest with ts-jest (`jest.config.ts` is loaded with Node's native type stripping, no ts-node)
- Test files: `*.test.ts` or `*.spec.ts` in `src/`
- Test builders available: `SurveyBuilder`, `RecordBuilder` in `src/tests/builder/`
- Use builders to create test fixtures rather than manual object construction
- Performance regressions are guarded by tests that count the work done (record copies, nodes read, validations visited: `src/record/record.performance.test.ts`, `countWork` in `src/tests/workCounter.ts`), not the time elapsed
- Builder exports: `SurveyObjectBuilders` (for survey structure) and `RecordNodeBuilders` (for record data)

## Linting Rules

- ESLint flat config (`eslint.config.mjs`), scoped to `src/**/*.{ts,tsx}`, extending `typescript-eslint` recommended
- Type-aware rules (`no-floating-promises`, `no-misused-promises`, `only-throw-error`) use `tsconfig.test.json`, so test files are linted with type information too
- Unused vars/args starting with `_` are allowed
- `@typescript-eslint/no-explicit-any` is OFF
- The codebase consistently uses `export type { ... }` for type-only exports (see `src/index.ts`), even though the `eslint-plugin-no-explicit-type-exports` plugin that used to enforce it was removed because it is not compatible with ESLint 10 — keep following the convention regardless
- ESLint is the only linter in use

## Package Publishing

- Published to GitHub Packages as `@openforis/arena-core`
- Requires GitHub authentication (see README.md)
- Version bumps are automated via CI: `release.yml` bumps the version and pushes a `v*` tag on every merge to master; `publish.yml`, triggered by the tag, tests, then publishes (the build runs in `prepack`) to GitHub Packages and to npmjs (trusted publishing with provenance) in two independent jobs, each skipped when the version is already in its registry (failed jobs can be re-run without bumping the version again)
- The version increment is chosen by `release.yml` (`phips28/gh-action-bump-version`) from the words contained **anywhere** in the merged commit message (Mergify squash-merges with the PR title as subject): `BREAKING CHANGE` or `major` → major, `feat` or `minor` → minor, otherwise patch. Use a `feat:` PR title for API additions or changes (new functions, parameters or types, deprecations), and keep the major words out of PR titles and commit messages unless a major release is intended
- Only `dist/**/*` files are included in the published package

## Commits and Pull Requests

- No Claude attribution: never add a `Co-Authored-By: Claude` trailer, a "Generated with Claude Code" line or a session link to commits and pull requests.
