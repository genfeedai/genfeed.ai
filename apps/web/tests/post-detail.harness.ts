import { PostStatus, TargetExecutionState } from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import type { PostsService } from '@genfeedai/services/content/posts.service';

/** A post as the API stores it: replies are rows that name their parent. */
export type StoredPost = Omit<Partial<IPost>, 'ingredients'> & {
  id: string;
  /** Ids of the attached media, in publishing order. */
  ingredients?: string[];
};

type PostWrite = Partial<StoredPost>;

/**
 * The posts API in memory, for specs of the post detail hooks: they assert the
 * thread the server ends up holding, not the requests that led there.
 */
export function createFakePostsApi(rows: StoredPost[]) {
  const server = {
    /** Return an error to have the API refuse that operation. */
    refuse: (_operation: string, _write: PostWrite): unknown => null,
    rows: rows.map((row) => ({ ...row })),
  };
  let created = 0;

  const perform = (operation: string, write: PostWrite) => {
    const refusal = server.refuse(operation, write);
    if (refusal) throw refusal;
  };
  const find = (id: string): StoredPost => {
    const row = server.rows.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`404: no post ${id}`);
    return row;
  };
  const replies = (id: string): StoredPost[] =>
    server.rows
      .filter(({ parentId }) => parentId === id)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const read = (id: string): IPost => {
    const toPost = ({ ingredients = [], ...row }: StoredPost) => ({
      ...row,
      ingredients: ingredients.map((ingredientId) => ({ id: ingredientId })),
    });
    return {
      ...toPost(find(id)),
      children: replies(id).map(toPost),
    } as unknown as IPost;
  };

  const service = {
    delete: async (id: string) => {
      perform('delete', { id });
      server.rows = server.rows.filter((row) => row !== find(id));
    },
    expandToThread: async (id: string, count: number) => {
      perform('expandToThread', { id });
      for (let order = 1; order < count; order += 1) {
        server.rows.push({
          description: '',
          id: `expanded-${order}`,
          order,
          parentId: id,
        });
      }
      return [read(id), ...replies(id).map((reply) => read(reply.id))];
    },
    patch: async (id: string, write: PostWrite) => {
      perform('patch', { ...write, id });
      Object.assign(find(id), write);
      return read(id);
    },
    post: async (write: PostWrite) => {
      perform('post', write);
      created += 1;
      const row = { ...write, id: `new-${created}` };
      server.rows.push(row);
      return read(row.id);
    },
  };

  return Object.assign(server, {
    find,
    getPostsService: async () => service as unknown as PostsService,
    read,
    /** The thread as stored: each reply's text, in publishing order. */
    thread: (id: string) => replies(id).map(({ description }) => description),
  });
}

export const DRAFT_POST: StoredPost = {
  credentialId: 'cred-1',
  description: 'Parent post',
  id: 'post-1',
  label: 'Parent',
  order: 0,
  status: PostStatus.DRAFT,
  targetExecutionState: TargetExecutionState.DRAFT,
};
