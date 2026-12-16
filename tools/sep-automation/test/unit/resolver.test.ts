import { describe, it, expect, vi } from 'vitest';
import { GitHubClient } from '../../src/github/client.js';
import { MaintainerResolver } from '../../src/maintainers/resolver.js';
import { createMockConfig, createMockLogger, asLogger } from '../mocks.js';

const MEMBERS: Record<string, string[]> = {
  'core-maintainers': ['core'],
  'python-sdk': ['sdk', 'core'],
  'transport-wg': ['group-member', 'core'],
  'auth-ig': ['interest-member'],
  maintainers: ['ladder-maintainer'],
  members: ['ladder-member'],
};

function team(slug: string, parent?: string) {
  return { slug, name: slug, parent: parent ? { slug: parent, name: parent } : null };
}

const BASE = [
  team('steering-committee'),
  team('core-maintainers', 'steering-committee'),
  team('sdk-maintainers', 'steering-committee'),
  team('python-sdk', 'sdk-maintainers'),
  team('transport-wg', 'working-groups'),
  team('interest-groups'),
  team('auth-ig', 'interest-groups'),
  team('maintainers'),
  team('members'),
];
const SEPARATE = [...BASE, team('working-groups')];
const NESTED = [...BASE, team('working-groups', 'steering-committee')];
const SPONSOR_TEAMS = [
  'core-maintainers',
  'maintainers',
  'python-sdk',
  'sdk-maintainers',
  'steering-committee',
  'transport-wg',
  'working-groups',
];

function createResolver(teams: ReturnType<typeof team>[]) {
  const client = new GitHubClient(createMockConfig());
  vi.spyOn(client, 'listOrgTeams').mockResolvedValue(teams as never);
  const getTeamMembers = vi
    .spyOn(client, 'getTeamMembers')
    .mockImplementation(async (_org, slug) => MEMBERS[slug] ?? []);
  const logger = createMockLogger();
  const resolver = new MaintainerResolver(createMockConfig(), client, asLogger(logger));
  return { resolver, getTeamMembers, logger };
}

describe('MaintainerResolver', () => {
  it.each([
    ['separate', SEPARATE],
    ['nested under steering-committee', NESTED],
  ])('finds the same sponsors with working-groups %s', async (_name, teams) => {
    const { resolver, getTeamMembers, logger } = createResolver(teams);
    for (const user of ['core', 'sdk', 'group-member', 'ladder-maintainer']) {
      expect(await resolver.canSponsor(user)).toBe(true);
    }
    for (const user of ['outsider', 'ladder-member', 'interest-member']) {
      expect(await resolver.canSponsor(user)).toBe(false);
    }
    expect(getTeamMembers.mock.calls.map(([, slug]) => slug).sort()).toEqual(SPONSOR_TEAMS);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns about a missing root team and keeps the others', async () => {
    const { resolver, logger } = createResolver(BASE.filter(t => t.slug !== 'transport-wg'));
    expect(await resolver.canSponsor('core')).toBe(true);
    expect(await resolver.canSponsor('ladder-maintainer')).toBe(true);
    expect(await resolver.canSponsor('group-member')).toBe(false);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      { teams: ['working-groups'] },
      expect.any(String)
    );
  });
});
