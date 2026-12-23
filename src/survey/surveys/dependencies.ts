import * as SurveyNodeDefs from './nodeDefs'
import {
  ArenaAnyNodeDef,
  ArenaNodeDefCode,
  ArenaNodeDefEntity,
  ArenaNodeDefExpression,
  ArenaNodeDefFile,
  NodeDefs,
  NodeDefType,
} from '../../nodeDef'
import { NodeDefExpressionEvaluator } from '../../nodeDefExpressionEvaluator'
import { findFunctionCallNames } from '../../expression/javascript/parser/expressionNodesFinder'

import { ArenaSurvey, ArenaSurveyDependency, ArenaSurveyDependencyGraph, SurveyDependencyType } from '../survey'
import { Arrays, Objects } from '../../utils'
import { NodeDefExpressionFactory } from '../../nodeDef/nodeDef'
import { ArenaUuid } from '../../common'

// dependency types stored as dictionary of booleans (node def uuid => true), not as dependents of a node def
const booleanDependencyTypes = new Set<SurveyDependencyType>([
  SurveyDependencyType.onUpdate,
  SurveyDependencyType.appInfo,
])

const functionNamesByBooleanDependencyType: { [key: string]: string[] } = {
  [SurveyDependencyType.onUpdate]: ['recordDateLastModified'],
  [SurveyDependencyType.appInfo]: ['appId', 'appIdLabel', 'appPlatform', 'appVersion'],
}

// sorted: dependents of every type are returned in the order of the types in the graph
const dependencyTypesSorted = Object.values(SurveyDependencyType).sort((typeA, typeB) => typeA.localeCompare(typeB))

const newDependencyGraph = (): ArenaSurveyDependencyGraph =>
  Object.fromEntries(dependencyTypesSorted.map((type) => [type, {}])) as ArenaSurveyDependencyGraph

const copyDependencyGraph = (graph: ArenaSurveyDependencyGraph): ArenaSurveyDependencyGraph => {
  const graphCopy = newDependencyGraph()
  for (const [type, dependencies] of Object.entries(graph)) {
    const dependenciesCopy: ArenaSurveyDependency = {}
    for (const [nodeDefUuid, value] of Object.entries(dependencies)) {
      dependenciesCopy[nodeDefUuid] = Array.isArray(value) ? [...value] : value
    }
    graphCopy[type as SurveyDependencyType] = dependenciesCopy
  }
  return graphCopy
}

const getDependencyGraph = (survey: ArenaSurvey): ArenaSurveyDependencyGraph =>
  survey.dependencyGraph ?? newDependencyGraph()

const getDependencies = (params: {
  graphs: ArenaSurveyDependencyGraph
  type: SurveyDependencyType
  nodeDefUuid: ArenaUuid
}): Array<string> => {
  const { graphs, type, nodeDefUuid } = params
  return booleanDependencyTypes.has(type) ? [] : ((graphs?.[type]?.[nodeDefUuid] ?? []) as ArenaUuid[])
}

export const getNodeDefDependents = (params: {
  survey: ArenaSurvey
  nodeDefUuid: ArenaUuid
  dependencyType?: SurveyDependencyType
}): ArenaAnyNodeDef[] => {
  const { survey, nodeDefUuid, dependencyType } = params
  const dependencyGraph = getDependencyGraph(survey)

  if (dependencyType) {
    // called many times in the record update loops: most of the times there are no dependents
    const uuids = getDependencies({ graphs: dependencyGraph, type: dependencyType, nodeDefUuid })
    if (uuids.length === 0) return []
    return SurveyNodeDefs.findNodeDefsByUuids({ survey, uuids: uuids.length === 1 ? uuids : [...new Set(uuids)] })
  }

  const dependentUuids = new Set<ArenaUuid>()
  for (const type of Object.values(SurveyDependencyType)) {
    for (const dependentUuid of getDependencies({ graphs: dependencyGraph, type, nodeDefUuid })) {
      dependentUuids.add(dependentUuid)
    }
  }
  return dependentUuids.size > 0 ? SurveyNodeDefs.findNodeDefsByUuids({ survey, uuids: [...dependentUuids] }) : []
}

const getBooleanDependencyTypeDependents = (params: {
  survey: ArenaSurvey
  dependencyType: SurveyDependencyType
}): ArenaAnyNodeDef[] => {
  const { survey, dependencyType } = params
  const dependencyGraph = getDependencyGraph(survey)
  const sourceDefUuids = Object.keys(dependencyGraph[dependencyType] ?? {})
  return sourceDefUuids.length > 0 ? SurveyNodeDefs.findNodeDefsByUuids({ survey, uuids: sourceDefUuids }) : []
}

/**
 * Returns the node defs to be evaluated again on every record update (their expressions use e.g. recordDateLastModified).
 */
export const getOnUpdateDependents = (params: { survey: ArenaSurvey }): ArenaAnyNodeDef[] =>
  getBooleanDependencyTypeDependents({ survey: params.survey, dependencyType: SurveyDependencyType.onUpdate })

/**
 * Returns the node defs to be evaluated again when a record is updated with a different app
 * (their expressions use the app info functions: appId, appIdLabel, appPlatform, appVersion).
 */
export const getAppInfoDependents = (params: { survey: ArenaSurvey }): ArenaAnyNodeDef[] =>
  getBooleanDependencyTypeDependents({ survey: params.survey, dependencyType: SurveyDependencyType.appInfo })

// UPDATE

// modifies the graph in place
const addDependency = (params: {
  graph: ArenaSurveyDependencyGraph
  type: SurveyDependencyType
  nodeDefUuid: ArenaUuid
  nodeDefDepUuid: ArenaUuid
}): void => {
  const { graph, type, nodeDefUuid, nodeDefDepUuid } = params
  // graphs built by previous versions could miss a dependency type
  graph[type] ??= {}
  graph[type][nodeDefUuid] ??= []
  const dependentUuids = graph[type][nodeDefUuid] as ArenaUuid[]
  // dependencies of a node def can be added again (e.g. when it is updated): keep each dependent only once
  if (!dependentUuids.includes(nodeDefDepUuid)) dependentUuids.push(nodeDefDepUuid)
}

// modifies the graph in place
const addExpressionsDependencies = async (params: {
  survey: ArenaSurvey
  nodeDef: ArenaAnyNodeDef
  graph: ArenaSurveyDependencyGraph
  type: SurveyDependencyType
  expressions: ArenaNodeDefExpression[]
}): Promise<void> => {
  const { survey, nodeDef, graph, type, expressions } = params
  if (expressions.length === 0) return

  const evaluator = new NodeDefExpressionEvaluator()
  const expressionStrings = expressions
    .flatMap(({ expression, applyIf }) => [expression, applyIf])
    .filter((expression): expression is string => !!expression)

  const references = await Promise.all(
    expressionStrings.map((expression) =>
      evaluator.findReferencedNodeDefUuidsWithNodeDates({
        expression,
        survey,
        nodeDef,
        isContextParent: true,
        // only the validation expressions can reference the node def itself (e.g. "dbh > 0")
        selfReferenceAllowed: type === SurveyDependencyType.validations,
      })
    )
  )

  const addDependencies = (dependencyType: SurveyDependencyType, sourceDefUuids: Iterable<ArenaUuid>): void => {
    for (const sourceDefUuid of sourceDefUuids) {
      // the referenced node def must exist
      const { uuid: nodeDefUuid } = SurveyNodeDefs.getNodeDefByUuid({ survey, uuid: sourceDefUuid })
      addDependency({ graph, type: dependencyType, nodeDefUuid, nodeDefDepUuid: nodeDef.uuid })
    }
  }
  for (const { referencedNodeDefUuids, nodeDateReferencedNodeDefUuids } of references) {
    addDependencies(type, referencedNodeDefUuids)
    // entities whose nodes dates are used in the expressions (nodeDateCreated, nodeDateModified)
    addDependencies(SurveyDependencyType.nodeDates, nodeDateReferencedNodeDefUuids)
  }

  // add boolean (onUpdate, appInfo) dependencies
  const calledFunctionNames = new Set(expressionStrings.flatMap((expression) => [...findFunctionCallNames(expression)]))
  for (const [booleanDependencyType, functionNames] of Object.entries(functionNamesByBooleanDependencyType)) {
    if (functionNames.some((functionName) => calledFunctionNames.has(functionName))) {
      const type = booleanDependencyType as SurveyDependencyType
      graph[type] ??= {}
      graph[type][nodeDef.uuid] = true
    }
  }
}

const getExpressionsByDependencyType = (
  nodeDef: ArenaAnyNodeDef
): { [type in SurveyDependencyType]?: ArenaNodeDefExpression[] } => {
  const toExpressions = (expression: string | undefined): ArenaNodeDefExpression[] =>
    expression ? [NodeDefExpressionFactory.createInstance({ expression })] : []

  const minCount = NodeDefs.getMinCount(nodeDef)
  const maxCount = NodeDefs.getMaxCount(nodeDef)
  return {
    [SurveyDependencyType.applicable]: NodeDefs.getApplicable(nodeDef),
    [SurveyDependencyType.defaultValues]: NodeDefs.getDefaultValues(nodeDef),
    [SurveyDependencyType.editable]: NodeDefs.getEditableIf(nodeDef),
    [SurveyDependencyType.required]: NodeDefs.getRequiredIf(nodeDef),
    [SurveyDependencyType.validations]: NodeDefs.getValidationsExpressions(nodeDef),
    [SurveyDependencyType.visible]: NodeDefs.getVisibleIf(nodeDef),
    // counts can be constant values
    [SurveyDependencyType.maxCount]: Array.isArray(maxCount) ? maxCount : [],
    [SurveyDependencyType.minCount]: Array.isArray(minCount) ? minCount : [],
    [SurveyDependencyType.fileName]:
      NodeDefs.getType(nodeDef) === NodeDefType.file
        ? toExpressions(NodeDefs.getFileNameExpression(nodeDef as ArenaNodeDefFile))
        : [],
    [SurveyDependencyType.enumeratingItems]: NodeDefs.isEntity(nodeDef)
      ? toExpressions(NodeDefs.getEnumeratingItemsExpression(nodeDef as ArenaNodeDefEntity))
      : [],
  }
}

export const addNodeDefDependencies = async (params: {
  nodeDef: ArenaAnyNodeDef
  survey: ArenaSurvey
  sideEffect?: boolean
}): Promise<ArenaSurvey> => {
  const { nodeDef, survey, sideEffect = false } = params
  const graphPrev = getDependencyGraph(survey)
  const graph = sideEffect ? graphPrev : copyDependencyGraph(graphPrev)

  for (const [type, expressions] of Object.entries(getExpressionsByDependencyType(nodeDef))) {
    // sequential: errors are thrown for the first not valid expression
    await addExpressionsDependencies({ survey, nodeDef, graph, type: type as SurveyDependencyType, expressions }) // NOSONAR
  }
  if (NodeDefs.getType(nodeDef) === NodeDefType.code) {
    const parentCodeDefUuid = NodeDefs.getParentCodeDefUuid(nodeDef as ArenaNodeDefCode)
    if (parentCodeDefUuid) {
      addDependency({
        graph,
        type: SurveyDependencyType.parentCode,
        nodeDefUuid: parentCodeDefUuid,
        nodeDefDepUuid: nodeDef.uuid,
      })
    }
  }
  if (sideEffect) {
    survey.dependencyGraph = graph
    return survey
  }
  return { ...survey, dependencyGraph: graph }
}

// DELETE

const _removeNodeDefDependenciesOfType = (params: {
  graphs: ArenaSurveyDependencyGraph
  dependencyType: SurveyDependencyType
  nodeDefUuid: ArenaUuid
}): ArenaSurveyDependencyGraph => {
  const { graphs, nodeDefUuid, dependencyType } = params

  const graphsUpdated = { ...graphs }
  let graphUpdated = { ...graphsUpdated[dependencyType] }
  // dissoc nodeDefUuid dependency as dependent
  graphUpdated = Objects.dissoc({ obj: graphUpdated, prop: nodeDefUuid })

  if (!booleanDependencyTypes.has(dependencyType)) {
    // dissoc nodeDefUuid dependency from sources (if any)
    for (const [key, dependentUuids] of Object.entries(graphUpdated)) {
      graphUpdated[key] = Arrays.removeItem(nodeDefUuid)(dependentUuids as ArenaUuid[])
    }
  }

  graphsUpdated[dependencyType] = graphUpdated
  return graphsUpdated
}

export const removeNodeDefDependencies = (params: {
  survey: ArenaSurvey
  nodeDefUuid: ArenaUuid
  dependencyType?: SurveyDependencyType
}): ArenaSurvey => {
  const { survey, nodeDefUuid, dependencyType = null } = params
  const graphs = getDependencyGraph(survey)
  const dependencyTypes = dependencyType ? [dependencyType] : (Object.keys(graphs) as SurveyDependencyType[])
  const graphsUpdated = dependencyTypes.reduce(
    (dependencyGraphAcc, type) =>
      _removeNodeDefDependenciesOfType({ graphs: dependencyGraphAcc, dependencyType: type, nodeDefUuid }),
    graphs
  )
  return { ...survey, dependencyGraph: graphsUpdated }
}

/**
 * Builds the dependency graph of the survey.
 *
 * @param survey - The survey.
 * @returns A copy of the survey with the dependency graph (the survey passed in is not modified).
 */
export const buildAndAssocDependencyGraph = async (survey: ArenaSurvey): Promise<ArenaSurvey> => {
  // the new graph belongs only to the copy of the survey: it can be modified in place
  const surveyUpdated: ArenaSurvey = { ...survey, dependencyGraph: newDependencyGraph() }
  for (const nodeDef of SurveyNodeDefs.getNodeDefsArray(survey)) {
    // sequential: each iteration updates the graph
    await addNodeDefDependencies({ nodeDef, survey: surveyUpdated, sideEffect: true }) // NOSONAR
  }
  return surveyUpdated
}
