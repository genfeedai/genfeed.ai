import { describe, expect, it } from 'vitest';
import {
  compareToBaseline,
  findIdOnlyRelations,
  renderBaseline,
} from './check-composite-tenant-relations';

const SCHEMA = `
model Organization {
  id String @id
}

model Brand {
  id             String @id
  organizationId String
  organization   Organization @relation(fields: [organizationId], references: [id])

  @@unique([id, organizationId])
}

model Post {
  id             String @id
  organizationId String
  brandId        String
  organization   Organization @relation(fields: [organizationId], references: [id])
  brand          Brand        @relation(fields: [brandId], references: [id])
  comments       Comment[]

  @@unique([id, organizationId])
}

model Comment {
  id             String @id
  organizationId String
  postId         String
  authorId       String
  post           Post   @relation(fields: [postId, organizationId], references: [id, organizationId])
  author         Account? @relation(fields: [authorId], references: [id])
}

model Account {
  id    String @id
  label String
}
`;

describe('check-composite-tenant-relations', () => {
  it('lists a relation between two organization-scoped models that joins on the id alone', () => {
    expect(findIdOnlyRelations(SCHEMA)).toEqual([
      { key: 'Post.brand', target: 'Brand' },
    ]);
  });

  it('does not list the organization relation, a composite relation, or a target without an organization', () => {
    const keys = findIdOnlyRelations(SCHEMA).map((relation) => relation.key);

    expect(keys).not.toContain('Post.organization');
    expect(keys).not.toContain('Comment.post');
    expect(keys).not.toContain('Comment.author');
  });

  it('lists a composite key that pairs the organization with the target id', () => {
    const schema = `${SCHEMA}
model Reply {
  id             String @id
  organizationId String
  postId         String
  post           Post   @relation(fields: [organizationId, postId], references: [id, organizationId])
}
`;

    expect(findIdOnlyRelations(schema).map((relation) => relation.key)).toEqual(
      ['Post.brand', 'Reply.post'],
    );
  });

  it('lists both sides of an implicit many-to-many relation, not an ordinary inverse field', () => {
    const schema = `${SCHEMA}
model Tag {
  id             String @id
  organizationId String
  posts          Post[]
}
`.replace(
      '  comments       Comment[]',
      '  comments       Comment[]\n  tags           Tag[]',
    );

    const keys = findIdOnlyRelations(schema).map((relation) => relation.key);

    expect(keys).toContain('Post.tags');
    expect(keys).toContain('Tag.posts');
    expect(keys).not.toContain('Post.comments');
  });

  it('fails a new id-only relation and a baseline entry that is composite now', () => {
    const relations = findIdOnlyRelations(SCHEMA);

    expect(compareToBaseline(relations, [])).toEqual({
      added: [{ key: 'Post.brand', target: 'Brand' }],
      stale: [],
    });
    expect(
      compareToBaseline(relations, ['Post.brand', 'Comment.post']),
    ).toEqual({ added: [], stale: ['Comment.post'] });
  });

  it('renders a baseline the check reads back as the same list', () => {
    const rendered = renderBaseline(findIdOnlyRelations(SCHEMA));

    expect(rendered).toContain("  'Post.brand',");
  });
});
