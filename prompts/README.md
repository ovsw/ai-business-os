# Prompts

The instructions of the agents, one folder per agent. Each folder is the source of truth for its texts; its README says where each text goes and how a change reaches the agent.

| Folder | Agent | Runs in |
|---|---|---|
| [lois](lois) | the Grok Bot named Lois, being phased out | Grok Bot |
| [lois-boton](lois-boton) | Lois, the Chief of Staff, whom Ovi talks to in Magoris | Botons on the Magoris server |
| [stb-r-pm](stb-r-pm) | the STB-R PM, project manager for STB-R | Botons on the Magoris server |
| [cpc-r-pm](cpc-r-pm) | the CPC-R PM, project manager for CPC-R | Botons on the Magoris server |
| [becky](becky) | Becky, the Worker who prepares the month-end paperwork for Maria, the accountant | Botons on the Magoris server |

Texts that run in Botons are checked against the server with `services/botons-server/botons-prompts-check.sh`.

## A new project manager

One command makes a project manager for a project in Magoris, from a checkout on forge (ssh to the Magoris server, and forge's `~/.config/ovs/secrets.env`). First the dry run, which says what each part would do and changes nothing; then the real one:

```
services/magoris/pm-add.py CPC-R --site "Cypress Cove" --repo cpc-r --t3-project <T3 project id> --dry-run
services/magoris/pm-add.py CPC-R --site "Cypress Cove" --repo cpc-r --t3-project <T3 project id>
```

`CPC-R` is the project's name in Magoris; the manager is "CPC-R PM". A project whose name is not a code in capitals (`DelGrossos.com`) adds one for the manager's names: `--short DGC` makes "DGC PM" and `prompts/dgc-pm/`. `--site` fills in "CPC-R, the Cypress Cove website". `--repo` is the fleet gateway's alias for the project's repository and `--t3-project` the id of that repository's project in T3 Code on forge; a project with no repository leaves both out and its manager gets no fleet connector.

It makes, and skips what is there already, so it can be run again after a failure:

- `prompts/cpc-r-pm/`, made from the STB-R PM's texts, and its row in the table above;
- the manager's seat in Magoris, on that project only, woken through the hook relay (Magoris's own command on the server, `magoris/server/src/agentSeat.ts`), its token kept in `secrets.env` as `MAGORIS_TOKEN_CPC_R_PM`;
- with `--repo`: a fleet gateway client on forge and that project only, its token kept as `T3_FLEET_GATEWAY_TOKEN_CPC_R_PM`, and the alias in `services/t3-fleet-gateway/config.json`;
- with `--repo`: the workers' seat in Magoris ("Claude", `MAGORIS_TOKEN_CLAUDE`) on the project, added with `MAGORIS_TOKEN_OVI`; a worker reads its task and reports there with it;
- in Botons: the connectors `tuff-cpc-r` (and `fleet-cpc-r`), the bot "CPC-R PM" with the STB-R PM's brain, model, access, time zone and group, and its routine "Tuff wake-up";
- the relay's lines in `services/hook-relay/server/hook-relay.toml` and the new keys in `services/SECRETS.md`.

It ends with the rest: a pull request with the repo's changes, then after the merge the relay's deploy (and the gateway's, with `--repo`), `services/botons-server/botons-prompts-check.sh`, and a mention of the manager on a task in its project, which it answers there.

Each manager reads the project's "How agents work on …" document in Magoris; the command does not make it.
