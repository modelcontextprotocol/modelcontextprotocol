import { describe, it, expect, vi } from 'vitest';
import { GitHubClient } from '../../src/github/client.js';
import { MaintainerResolver } from '../../src/maintainers/resolver.js';
import { createMockConfig, createMockLogger, asLogger } from '../mocks.js';

const MEMBERS: Record<string, string[]> = {
  'core-maintainers': ['core'],
  'python-sdk': ['sdk', 'core'],
  'transport-wg': ['group-member', 'core'],
  'auth-ig': ['interest-member'],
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
  team('auth-ig', 'interest-groups'),
  team('members'),
];
const SEPARATE = [...BASE, team('working-groups'), team('interest-groups')];
const NESTED = [
  ...BASE,
  team('working-groups', 'steering-committee'),
  team('interest-groups', 'steering-committee'),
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
  ])('finds the same sponsors with the group teams %s', async (_name, teams) => {
    const { resolver, getTeamMembers, logger } = createResolver(teams);
    for (const user of ['core', 'sdk', 'group-member', 'interest-member']) {
      expect(await resolver.canSponsor(user)).toBe(true);
    }
    for (const user of ['outsider', 'ladder-member']) {
      expect(await resolver.canSponsor(user)).toBe(false);
    }
    // Every team except `members`, each read once
    expect(getTeamMembers).toHaveBeenCalledTimes(teams.length - 1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns about a missing root team and keeps the others', async () => {
    const { resolver, logger } = createResolver(
      SEPARATE.filter(t => t.slug !== 'interest-groups')
    );
    expect(await resolver.canSponsor('core')).toBe(true);
    expect(await resolver.canSponsor('interest-member')).toBe(false);
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
