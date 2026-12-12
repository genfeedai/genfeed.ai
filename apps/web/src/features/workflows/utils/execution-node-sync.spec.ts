import {
  ReviewGateStatus,
  WORKFLOW_NODE_RESULT_SKIPPED,
  WorkflowExecutionStatus,
  WorkflowNodeStatus,
} from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

import {
  buildExecutionNodePatch,
  buildExecutionNodePatches,
} from './execution-node-sync';

describe('execution-node-sync', () => {
  it('retains the ordered review set and clears it on a later single input', () => {
    const urls = [
      'https://cdn.example.com/1.png',
      'https://cdn.example.com/2.png',
    ];
    const review = (inputMediaUrls?: string[]) =>
      buildExecutionNodePatch({
        nodeId: 'gate',
        nodeType: 'reviewGate',
        output: { inputMedia: urls[0], inputMediaUrls },
        status: WorkflowExecutionStatus.RUNNING,
      })?.patch;
    expect(review(urls)).toMatchObject({ inputMediaUrls: urls });
    expect(review()).toMatchObject({ inputMediaUrls: [] });
  });

  it.each([
    ['images', 'image'],
    ['videos', 'video'],
  ])('previews extensionless %s from the library', (folder, type) => {
    const patch = buildExecutionNodePatch({
      nodeId: 'gate',
      nodeType: 'reviewGate',
      output: { inputMedia: `https://cdn.example.com/${folder}/id?token=abc` },
      status: WorkflowExecutionStatus.RUNNING,
    });
    expect(patch?.patch.inputType).toBe(type);
  });

  it('hydrates pending review gate execution output into node data', () => {
    const patch = buildExecutionNodePatch({
      nodeId: 'review-1',
      nodeType: 'reviewGate',
      output: {
        approvalId: 'exec-1',
        approvalStatus: 'pending',
        inputCaption: 'Ready to approve',
        inputMedia: 'https://cdn.example.com/image.jpg',
      },
      status: WorkflowExecutionStatus.RUNNING,
    });

    expect(patch).toEqual({
      nodeId: 'review-1',
      patch: expect.objectContaining({
        approvalId: 'exec-1',
        approvalStatus: ReviewGateStatus.PENDING,
        inputCaption: 'Ready to approve',
        inputMedia: 'https://cdn.example.com/image.jpg',
        inputType: 'image',
        outputCaption: null,
        outputMedia: null,
        status: WorkflowNodeStatus.PROCESSING,
      }),
    });
  });

  it.each([
    ['https://cdn.example.com/background.wav?signature=x', undefined],
    ['https://api.example.com/musics/background-1', undefined],
    ['https://api.example.com/audios/background-1', undefined],
    ['https://cdn.example.com/extensionless-asset', 'audio'],
  ])('hydrates playable review audio for %s', (inputMedia, inputType) => {
    const result = buildExecutionNodePatch({
      nodeId: 'review-audio',
      nodeType: 'reviewGate',
      status: WorkflowExecutionStatus.RUNNING,
      output: {
        approvalId: 'approval-audio',
        approvalStatus: 'pending',
        inputMedia,
        ...(inputType ? { inputType } : {}),
      },
    });
    expect(result?.patch).toMatchObject({
      inputType: 'audio',
      inputMedia,
      outputMedia: null,
    });
  });

  it('hydrates approved review gate execution output into node data', () => {
    const patch = buildExecutionNodePatch({
      nodeId: 'review-1',
      nodeType: 'reviewGate',
      output: {
        approvalId: 'exec-1',
        approvalStatus: 'approved',
        approvedAt: '2026-03-31T08:00:00.000Z',
        approvedBy: 'user-1',
        inputCaption: 'Ready to approve',
        inputMedia: 'https://cdn.example.com/video.mp4',
        outputCaption: 'Ready to approve',
      },
      status: WorkflowExecutionStatus.COMPLETED,
    });

    expect(patch).toEqual({
      nodeId: 'review-1',
      patch: expect.objectContaining({
        approvalId: 'exec-1',
        approvalStatus: ReviewGateStatus.APPROVED,
        approvedAt: '2026-03-31T08:00:00.000Z',
        approvedBy: 'user-1',
        inputType: 'video',
        outputCaption: 'Ready to approve',
        outputMedia: 'https://cdn.example.com/video.mp4',
        status: WorkflowNodeStatus.COMPLETE,
      }),
    });
  });

  it('maps rejected review gate output and propagates the rejection reason', () => {
    const patch = buildExecutionNodePatch({
      error: 'Rejected via review gate',
      nodeId: 'review-1',
      nodeType: 'reviewGate',
      output: {
        approvalId: 'exec-1',
        approvalStatus: 'rejected',
        inputCaption: 'Needs changes',
        rejectionReason: 'Rejected via review gate',
      },
      status: WorkflowExecutionStatus.FAILED,
    });

    expect(patch).toEqual({
      nodeId: 'review-1',
      patch: expect.objectContaining({
        approvalId: 'exec-1',
        approvalStatus: ReviewGateStatus.REJECTED,
        error: 'Rejected via review gate',
        outputCaption: null,
        outputMedia: null,
        rejectionReason: 'Rejected via review gate',
        status: WorkflowNodeStatus.ERROR,
      }),
    });
  });

  it('builds patches for the full execution payload', () => {
    const patches = buildExecutionNodePatches({
      nodeResults: [
        {
          nodeId: 'node-1',
          nodeType: 'postReply',
          status: WorkflowExecutionStatus.COMPLETED,
        },
        {
          nodeId: 'review-1',
          nodeType: 'reviewGate',
          output: {
            approvalId: 'exec-1',
            approvalStatus: 'pending',
          },
          status: WorkflowExecutionStatus.RUNNING,
        },
      ],
    });

    expect(patches).toHaveLength(2);
    expect(patches[0]).toEqual({
      nodeId: 'node-1',
      patch: {
        error: undefined,
        status: WorkflowNodeStatus.COMPLETE,
      },
    });
  });

  it('maps cancelled executions to idle nodes', () => {
    const patch = buildExecutionNodePatch({
      nodeId: 'node-1',
      nodeType: 'postReply',
      status: WorkflowExecutionStatus.CANCELLED,
    });

    expect(patch?.patch.status).toBe(WorkflowNodeStatus.IDLE);
  });

  it('shows a skipped node as complete, never idle', () => {
    const patch = buildExecutionNodePatch({
      nodeId: 'node-1',
      nodeType: 'postReply',
      status: WORKFLOW_NODE_RESULT_SKIPPED,
    });

    expect(patch?.patch.status).toBe(WorkflowNodeStatus.COMPLETE);
  });
});
