# Prompts

The instructions of the agents, one folder per agent. Each folder is the source of truth for its texts; its README says where each text goes and how a change reaches the agent.

| Folder | Agent | Runs in |
|---|---|---|
| [lois](lois) | Lois, the Chief of Staff | Grok Bot |
| [stb-r-pm](stb-r-pm) | the STB-R PM, project manager for STB-R | Botons on the Magoris server |

Texts that run in Botons are checked against the server with `services/botons-server/botons-prompts-check.sh`.
