export interface AddWorkflowDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

export interface EmptyWorkflowStateProps {
  onCreate: () => void;
}
