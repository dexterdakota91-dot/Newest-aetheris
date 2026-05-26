const fs = require('fs');
let content = fs.readFileSync('src/components/AgentCard.tsx', 'utf8');

content = content.replace(/import \{\n\s*Dialog,[\s\S]*?\} from "@\/components\/ui\/dialog";\n/, '');

// Add Chevron imports
content = content.replace("import { X } from 'lucide-react';", "import { X, ChevronDown, ChevronUp } from 'lucide-react';");

content = content.replace(
  'export function AgentCard({ agent, projectId }: { agent: Agent, projectId: string }) {',
  'export function AgentCard({ agent, projectId }: { agent: Agent, projectId: string }) {\n  const [isExpanded, setIsExpanded] = useState(false);'
);

let renderSection1 = `  return (
    <div className="aetheris-card transition-all group border border-border rounded-xl mx-auto w-full mb-4">
      <div className="cursor-pointer" onClick={() => setIsExpanded(!isExpanded)}>
        <CardContent className="p-4 flex items-center gap-4">
          <div className="relative">
            <Avatar className="w-12 h-12 border border-accent/30 bg-secondary flex items-center justify-center">
              <div className="text-primary">{getAgentIcon(agent.archetype)}</div>
            </Avatar>
            <div className={cn(
              "absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-background",
              (agent.status === 'working' || agent.status === 'busy') ? "bg-primary animate-pulse" : 
              agent.status === 'thinking' ? "bg-blue-400 animate-pulse" :
              agent.status === 'waiting-for-input' ? "bg-amber-500 animate-bounce" : "bg-muted"
            )} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold truncate group-hover:text-primary transition-colors">{agent.name}</p>
            <p className="text-[10px] text-muted-foreground truncate uppercase tracking-wider">{agent.archetype || agent.role}</p>
            <div className="text-[10px] mt-1">{getStatusIndicator(displayStatus)}</div>
          </div>
          <div>
            {isExpanded ? <ChevronUp size={16} className="text-muted-foreground" /> : <ChevronDown size={16} className="text-muted-foreground" />}
          </div>
        </CardContent>
        {agent.currentTask && (
          <div className="px-4 pb-4">
            <div className="text-[10px] uppercase text-muted-foreground mb-1">Current Task</div>
            <div className="text-xs truncate italic">"{agent.currentTask}"</div>
          </div>
        )}
      </div>

      {isExpanded && (
        <div className="border-t border-accent/10 p-4 space-y-6 bg-accent/5 rounded-b-xl">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-foreground font-heading font-medium">
              {getAgentIcon(agent.archetype)} Agent Configuration
            </div>
            <p className="text-sm text-muted-foreground">Customize agent identity and behavior</p>
          </div>
`;

let beforeDialogIndex = content.indexOf('return (\n    <Dialog>');
let afterDialogHeaderIndex = content.indexOf('{agent.status === \'waiting-for-input\' &&');

if (beforeDialogIndex !== -1 && afterDialogHeaderIndex !== -1) {
  content = content.substring(0, beforeDialogIndex) + renderSection1 + content.substring(afterDialogHeaderIndex);
  
  content = content.replace(/<DialogClose className=\{buttonVariants\(\{ variant: 'outline' \}\)\}>Close<\/DialogClose>/g, '<button className={cn(buttonVariants({ variant: \'outline\' }), "cursor-pointer")} onClick={() => setIsExpanded(false)}>Close</button>');
  content = content.replace(/<\/DialogContent>\n\s*<\/Dialog>/, '      )}\n    </div>');
  
  fs.writeFileSync('src/components/AgentCard.tsx', content);
  console.log("Updated AgentCard.tsx successfully");
} else {
  console.log("Indices not found for patching");
}
