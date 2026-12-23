/** Consulta do assistente sobre a estrutura de governo de um exercício: órgãos, unidades e quem as executa. */

import { listGovernmentStructure } from '@/lib/government-structure';
import { organizationAcronym } from '@/lib/organization-acronym';
import { prisma } from '@/lib/prisma';
import type { AssistantDataSource } from './data-sources';
import { FilterError, requireEntity } from './execution-query';
import type { ToolExecutionOutput } from './harness';
import { prepareSearchText, searchItems } from './text-search';
import { organizationLabel, paged, plural, textArg, yearArg, type Args } from './tool-args';

export async function getGovernmentStructure(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const year = yearArg(args) ?? (await source.defaultYear());
  const { organizations } = await listGovernmentStructure(year);
  if (year == null || organizations.length === 0) throw new FilterError(`Não há estrutura de governo cadastrada para ${year ?? 'o exercício pedido'}.`);
  const mappings = await prisma.exerciseUnitExecutor.findMany({ where: { year } });

  const names = new Map(organizations.map((org) => [org.code, organizationLabel(org.code, org.name)]));
  const unitNames = new Map<string, string>(organizations.flatMap((org) => org.units.map((unit) => [`${org.code}/${unit.code}`, unit.name] as const)));
  const executors = new Map(mappings.map((row) => [`${row.organizationCode}/${row.unitCode}`, row]));

  const organizationQuery = textArg(args, 'organization');
  const chosen = organizationQuery
    ? requireEntity('órgão', organizationQuery, organizations.map(({ code, name }) => ({ code, name, acronym: organizationAcronym(code, name) }))).code
    : null;
  const query = textArg(args, 'query');
  let units = organizations
    .filter((org) => !chosen || org.code === chosen)
    .flatMap((org) => org.units.map((unit) => ({ ...unit, org, key: `${org.code}/${unit.code}` })));
  if (query) {
    units = searchItems(units, query, (unit) => prepareSearchText(`${unit.key} ${unit.name} ${unit.org.name}`), { allowPartial: false }).items;
    if (units.length === 0) throw new FilterError(`Nenhuma unidade de ${year} corresponde a "${query}".`);
  }

  const { rows, ...paging } = paged(args, units, 60, 100);
  return {
    data: {
      year,
      applied: { organization: chosen ? names.get(chosen) : undefined, text: query },
      note: 'Estrutura do exercício, só com o que está no QDD dele. executedBy aparece quando a unidade é executada por outro órgão ou por outra unidade; sem ele, quem executa é o próprio órgão. relocated = unidade remanejada entre órgãos.',
      ...(!chosen && !query
        ? {
            organizations: organizations.map((org) => ({
              code: org.code,
              name: org.name,
              acronym: organizationAcronym(org.code, org.name),
              type: org.type,
              units: org.units.length,
            })),
          }
        : {}),
      totalUnits: units.length,
      ...paging,
      units: rows.map((unit) => {
        const executor = executors.get(unit.key);
        const custom = executor && (executor.executorOrgCode !== unit.org.code || executor.executorUnitCode);
        const executorUnit = custom && executor.executorUnitCode ? `${executor.executorOrgCode}/${executor.executorUnitCode}` : null;
        return {
          code: unit.key,
          name: unit.name,
          ...(chosen ? {} : { organization: organizationAcronym(unit.org.code, unit.org.name) }),
          ...(unit.relocated ? { relocated: true } : {}),
          ...(custom
            ? {
                executedBy: executorUnit
                  ? `${executorUnit} — ${unitNames.get(executorUnit) ?? names.get(executor.executorOrgCode) ?? ''}`
                  : (names.get(executor.executorOrgCode) ?? executor.executorOrgCode),
              }
            : {}),
        };
      }),
    },
    summary: `${plural(units.length, 'unidade', 'unidades')} em ${year}`,
  };
}
