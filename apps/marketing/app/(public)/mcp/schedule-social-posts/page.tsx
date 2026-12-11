import { stringifyJsonLd } from '@data/json-ld';
import {
  buildMcpScheduleJsonLd,
  MCP_SCHEDULE_DESCRIPTION,
  MCP_SCHEDULE_PATH,
  MCP_SCHEDULE_TITLE,
} from '@data/mcp-schedule.data';
import McpScheduleContent from '@public/mcp/mcp-schedule-content';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

export const generateMetadata = createPageMetadataWithCanonical(
  MCP_SCHEDULE_TITLE,
  MCP_SCHEDULE_DESCRIPTION,
  MCP_SCHEDULE_PATH,
);

export default function McpSchedulePage(): React.ReactElement {
  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(buildMcpScheduleJsonLd())}
      </script>
      <McpScheduleContent />
    </>
  );
}
