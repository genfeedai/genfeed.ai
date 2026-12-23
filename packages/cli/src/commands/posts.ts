import { readFileSync } from 'node:fs';
import { confirm } from '@inquirer/prompts';
import chalk from 'chalk';
import { Command } from 'commander';
import ora from 'ora';
import { requireAuth } from '@/api/client';
import { deletePost, editPost, listPosts } from '@/api/posts';
import {
  formatHeader,
  formatLabel,
  formatSuccess,
  formatWarning,
  print,
  printJson,
} from '@/ui/theme';
import { GenfeedError, handleError } from '@/utils/errors';
import { parsePositiveInteger } from '@/utils/options';

export const postsCommand = new Command('posts').description(
  'Manage published and scheduled posts'
);

postsCommand
  .command('list')
  .description('List posts')
  .option('--platform <platform>', 'Filter by platform (twitter, instagram, linkedin, tiktok)')
  .option('--execution-state <state>', 'Filter by execution state (draft, scheduled, published)')
  .option('-l, --limit <n>', 'Max items', parsePositiveInteger, 20)
  .option('--json', 'Output as JSON')
  .action(async (options) => {
    try {
      await requireAuth();

      const spinner = ora('Fetching posts...').start();
      const posts = await listPosts({
        executionState: options.executionState,
        limit: options.limit,
        platform: options.platform,
      });
      spinner.stop();

      if (posts.length === 0) {
        if (options.json) {
          printJson([]);
          return;
        }
        print(chalk.dim('No posts found.'));
        return;
      }

      if (options.json) {
        printJson(posts);
        return;
      }

      print(formatHeader(`\nPosts (${posts.length}):\n`));

      for (const post of posts) {
        const platform = post.platform ? chalk.blue(`[${post.platform}]`) : '';
        const status = post.status
          ? post.status === 'published'
            ? chalk.green(post.status)
            : post.status === 'scheduled'
              ? chalk.yellow(post.status)
              : chalk.dim(post.status)
          : '';
        const date = post.publishedAt
          ? chalk.dim(new Date(post.publishedAt).toLocaleString())
          : post.scheduledAt
            ? chalk.dim(`scheduled: ${new Date(post.scheduledAt).toLocaleString()}`)
            : '';

        print(`  ${platform} ${status} ${date}`);
        if (post.title) {
          print(`    ${post.title}`);
        }
        print(`    ${chalk.dim(post.id)}`);
        print();
      }
    } catch (error) {
      handleError(error);
    }
  });

postsCommand
  .command('delete')
  .description(
    'Delete a post from Genfeed, published ones included. The copy on the social network stays unless --on-platform is given'
  )
  .argument('<id>', 'Post ID')
  .option('--with-media', 'Also delete the Library media only this post uses')
  .option(
    '--on-platform',
    'Also delete the post on its social network first (X, Mastodon and Facebook Pages; refused on other platforms)'
  )
  .option('-f, --force', 'Skip confirmation')
  .option('--json', 'Output as JSON')
  .action(async (id: string, options) => {
    try {
      await requireAuth();

      if (!options.force) {
        const confirmed = await confirm({
          default: false,
          message: `Delete post ${id}${options.withMedia ? ' and the Library media only it uses' : ''}? ${
            options.onPlatform
              ? 'It is also deleted on its social network.'
              : 'A published post stays live on its network.'
          }`,
        });
        if (!confirmed) {
          print(formatWarning('Delete cancelled'));
          return;
        }
      }

      const spinner = options.json ? undefined : ora('Deleting post...').start();
      try {
        const removal = await deletePost(id, {
          deleteOnPlatform: options.onPlatform === true,
          includeMedia: options.withMedia === true,
        });
        spinner?.stop();

        if (options.json) {
          printJson(removal);
          return;
        }

        print(formatSuccess('Post deleted from Genfeed'));
        print(formatLabel('ID', removal.postId));
        print(formatLabel('Was', removal.previousStatus));
        print(formatLabel('Media deleted', String(removal.media.deleted.length)));
        for (const kept of removal.media.kept) {
          print(formatLabel('Media kept', `${kept.id} (${kept.reason})`));
        }
        if (removal.deletedOnPlatform) {
          print(formatLabel('Deleted on', removal.platform ?? 'its network'));
        } else if (removal.publishedUrl) {
          print(
            formatWarning(
              `Still live on ${removal.platform ?? 'its network'}: ${removal.publishedUrl}`
            )
          );
        } else if (removal.draftUrl) {
          print(
            formatWarning(
              `The draft is still on ${removal.platform ?? 'its network'}: ${removal.draftUrl}`
            )
          );
        }
        if (!removal.verified.postGone || !removal.verified.mediaGone) {
          print(formatWarning('Read-back failed: the post or its media still resolves'));
        }
      } catch (error) {
        spinner?.fail('Failed to delete post');
        throw error;
      }
    } catch (error) {
      handleError(error);
    }
  });

postsCommand
  .command('edit')
  .description(
    'Edit a published post on its social network and in Genfeed, or update only Genfeed’s stored copy with --local-only'
  )
  .argument('<id>', 'Post ID')
  .option('--text <text>', 'New post body or caption')
  .option('--text-file <path>', 'Read the new post body or caption from a file')
  .option('--title <title>', 'New title (on networks that keep a title, or with --local-only)')
  .option('--brand-id <brandId>', 'Optional brand ID the post must belong to')
  .option(
    '--local-only',
    'Update only Genfeed’s stored copy without calling the social network (for posts edited manually on X, Instagram or another network)'
  )
  .option('-f, --force', 'Skip confirmation')
  .option('--json', 'Output as JSON')
  .action(async (id: string, options) => {
    try {
      if (options.text !== undefined && options.textFile !== undefined) {
        throw new GenfeedError('Pass either --text or --text-file, not both');
      }

      const description =
        options.textFile !== undefined
          ? readFileSync(String(options.textFile), 'utf8').trim()
          : options.text !== undefined
            ? String(options.text)
            : undefined;
      const label = options.title !== undefined ? String(options.title) : undefined;

      if (description === undefined && label === undefined) {
        throw new GenfeedError('Pass at least one of --text, --text-file or --title');
      }
      if (description !== undefined && !description.trim()) {
        throw new GenfeedError('Post text cannot be empty');
      }

      await requireAuth();

      const localOnly = options.localOnly === true;
      if (!options.force) {
        const confirmed = await confirm({
          default: false,
          message: localOnly
            ? `Update Genfeed's stored copy of post ${id} only? The copy on its social network will not be changed.`
            : `Edit published post ${id} on its social network and in Genfeed?`,
        });
        if (!confirmed) {
          print(formatWarning('Edit cancelled'));
          return;
        }
      }

      const spinner = options.json ? undefined : ora('Editing post...').start();
      try {
        const edited = await editPost(id, {
          ...(options.brandId ? { brandId: String(options.brandId) } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(label !== undefined ? { label } : {}),
          ...(localOnly ? { localOnly: true } : {}),
        });
        spinner?.stop();

        if (options.json) {
          printJson(edited);
          return;
        }

        if (edited.editedOnPlatform) {
          print(formatSuccess(`Post edited on ${edited.platform} and in Genfeed`));
        } else {
          print(formatSuccess('Post updated in Genfeed only'));
          print(formatWarning(`Network copy on ${edited.platform} was not changed by Genfeed`));
        }
        print(formatLabel('ID', edited.postId));
        print(formatLabel('Platform', edited.platform));
        if (edited.label) {
          print(formatLabel('Title', edited.label));
        }
        if (edited.publishedUrl) {
          print(formatLabel('URL', edited.publishedUrl));
        } else if (edited.draftUrl) {
          print(formatLabel('Draft URL', edited.draftUrl));
        }
      } catch (error) {
        spinner?.fail('Failed to edit post');
        throw error;
      }
    } catch (error) {
      handleError(error);
    }
  });
