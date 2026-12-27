# What the bundle says about Hermes

Source: `workers/sylvie/code/worker.js` (27,385,574 bytes, sha256 in `references.json`).

## Counts

| kind | occurrences |
| --- | --- |
| case-insensitive mention | 84 |
| home env | 5 |
| skills env | 3 |
| model id | 1 |
| config file | 1 |
| ephemeral prompt | 1 |
| active skill lookup | 1 |
| skill map | 1 |
| ACP launch block | 1 |
| engine registry entry | 1 |
| engine metadata | 1 |
| vendor path | 1 |
| python env | 1 |

## The engine, as registered

```js
hermes:{id:"hermes",name:"Hermes Agent",summary:"general-purpose agent with skills, memory and a rich toolset",protocol:"acp",approvals:"risky",sylvieTools:"acp-unadvertised",license:"MIT",source:"agents/hermes-agent",envBin:"SYLVIE_HERMES_PYTHON"}
```

## The Hermes skill map

```json
{
  "skills": [
    {
      "skill": "obliteratus",
      "package_path": "mlops/obliteratus"
    },
    {
      "skill": "godmode",
      "package_path": "security/godmode"
    }
  ]
}
```

## Model ids mentioned

```json
{
  "model_ids": [
    "hermes-4-405b"
  ]
}
```

## Every reference

| line | byte | kind | match |
| --- | --- | --- | --- |
| 3357 | 4375715 | case-insensitive mention | `hermes` |
| 3357 | 4379912 | case-insensitive mention | `hermes` |
| 3357 | 4383057 | case-insensitive mention | `hermes` |
| 3357 | 4384279 | case-insensitive mention | `hermes` |
| 3357 | 4385094 | case-insensitive mention | `hermes` |
| 3357 | 4386349 | case-insensitive mention | `hermes` |
| 3559 | 7298800 | case-insensitive mention | `hermes` |
| 3559 | 7298811 | case-insensitive mention | `hermes` |
| 3559 | 7299395 | case-insensitive mention | `hermes` |
| 3926 | 7857125 | case-insensitive mention | `Hermes` |
| 3928 | 7857181 | case-insensitive mention | `hermes` |
| 3928 | 7857181 | model id | `hermes-4-405b\` **Strategy:** Hermes models are alrea` |
| 3929 | 7857211 | case-insensitive mention | `Hermes` |
| 3940 | 7858489 | case-insensitive mention | `Hermes` |
| 3944 | 7858590 | case-insensitive mention | `hermes` |
| 3944 | 7858590 | config file | `hermes/config.yaml` |
| 3958 | 7858868 | ephemeral prompt | `HERMES_EPHEMERAL_SYSTEM_PROMPT=` |
| 3959 | 7858936 | case-insensitive mention | `hermes` |
| 3965 | 7859045 | home env | `HERMES_HOME` |
| 3965 | 7859082 | case-insensitive mention | `hermes` |
| 3977 | 7861482 | case-insensitive mention | `Hermes` |
| 3977 | 7862367 | case-insensitive mention | `Hermes` |
| 4018 | 7866081 | case-insensitive mention | `Hermes` |
| 4018 | 7870332 | active skill lookup | `async function activeHermesSkills(){return(await listSkills()).filter(s4=>s4.status==="active").flatMap(s4=>HERMES_SKILL` |
| 4018 | 7870353 | case-insensitive mention | `Hermes` |
| 4018 | 7870440 | skills env | `HERMES_SKILLS.get(s4.name` |
| 4026 | 7878185 | skills env | `HERMES_SKILLS` |
| 4026 | 7881695 | case-insensitive mention | `Hermes` |
| 4026 | 7882092 | case-insensitive mention | `Hermes` |
| 4026 | 7882127 | case-insensitive mention | `hermes` |
| 4026 | 7882397 | case-insensitive mention | `Hermes` |
| 4026 | 7882768 | case-insensitive mention | `Hermes` |
| 4026 | 7883325 | case-insensitive mention | `Hermes` |
| 4026 | 7883360 | case-insensitive mention | `hermes` |
| 4026 | 7883512 | case-insensitive mention | `Hermes` |
| 4026 | 7883713 | case-insensitive mention | `Hermes` |
| 4026 | 7884058 | case-insensitive mention | `Hermes` |
| 4026 | 7884789 | case-insensitive mention | `Hermes` |
| 4026 | 7913933 | skill map | `HERMES_SKILLS=new Map([["obliteratus","mlops/obliteratus"],["godmode","security/godmode"]])` |
| 4026 | 7913933 | skills env | `HERMES_SKILLS=new Map([[` |
| 4568 | 9348362 | case-insensitive mention | `hermes` |
| 4568 | 9348844 | case-insensitive mention | `hermes` |
| 4570 | 9350499 | case-insensitive mention | `hermes` |
| 4570 | 9351720 | ACP launch block | `function acpLaunch(id2,m10,model,hermesSkills=[],home=engineHome(id2)){let env4=baseEnv(home);if(model&&(env4.SYLVIE_ENG` |
| 4570 | 9351753 | case-insensitive mention | `hermes` |
| 4570 | 9351873 | case-insensitive mention | `hermes` |
| 4570 | 9351954 | case-insensitive mention | `hermes` |
| 4570 | 9352021 | home env | `HERMES_HOME` |
| 4570 | 9352038 | home env | `HERMES_HOME=process.env.SYLVIE_HERMES_HOME` |
| 4570 | 9352113 | case-insensitive mention | `Hermes` |
| 4570 | 9352141 | home env | `HERMES_HOME=home` |
| 4570 | 9352289 | case-insensitive mention | `hermes` |
| 4570 | 9352332 | case-insensitive mention | `hermes` |
| 4570 | 9355543 | case-insensitive mention | `hermes` |
| 4570 | 9355543 | engine registry entry | `hermes:{id:"hermes",name:"Hermes Agent",summary:"general-purpose agent with skills, memory and a rich toolset",protocol:` |
| 4570 | 9355550 | engine metadata | `{id:"hermes",name:"Hermes Agent",summary:"general-purpose agent with skills, memory and a rich toolset",protocol:"acp",a` |
| 4570 | 9355555 | case-insensitive mention | `hermes` |
| 4570 | 9355569 | case-insensitive mention | `Hermes` |
| 4570 | 9355740 | vendor path | `agents/hermes-agent` |
| 4570 | 9355747 | case-insensitive mention | `hermes` |
| 4570 | 9355776 | python env | `HERMES_PYTHON` |
| 4570 | 9358271 | case-insensitive mention | `hermes` |
| 4582 | 9372670 | case-insensitive mention | `hermes` |
| 4582 | 9375695 | case-insensitive mention | `hermes` |
| 4582 | 9375725 | home env | `HERMES_HOME` |
| 4582 | 9376019 | case-insensitive mention | `hermes` |
| 4582 | 9376039 | case-insensitive mention | `Hermes` |
| 4582 | 9376526 | case-insensitive mention | `hermes` |
| 4582 | 9376553 | case-insensitive mention | `hermes` |
| 4582 | 9376565 | case-insensitive mention | `hermes` |
| 4582 | 9376591 | case-insensitive mention | `Hermes` |
| 4582 | 9376653 | case-insensitive mention | `hermes` |
| 4582 | 9376701 | case-insensitive mention | `hermes` |
| 4582 | 9376716 | case-insensitive mention | `hermes` |
| 4582 | 9378068 | case-insensitive mention | `hermes` |
| 4585 | 9378258 | case-insensitive mention | `hermes` |
| 4585 | 9383170 | case-insensitive mention | `Hermes` |
| 4585 | 9384800 | case-insensitive mention | `hermes` |
| 4623 | 9479221 | case-insensitive mention | `hermes` |
| 4623 | 9479241 | case-insensitive mention | `Hermes` |
| 4623 | 9479287 | case-insensitive mention | `hermes` |
| 4623 | 9490948 | case-insensitive mention | `hermes` |
| 4623 | 9491382 | case-insensitive mention | `hermes` |
| 4623 | 9491597 | case-insensitive mention | `hermes` |
| 4623 | 9491744 | case-insensitive mention | `hermes` |
| 4623 | 9491964 | case-insensitive mention | `hermes` |
| 4623 | 9492722 | case-insensitive mention | `hermes` |
| 4623 | 9493205 | case-insensitive mention | `hermes` |
| 4623 | 9493923 | case-insensitive mention | `hermes` |
| 4623 | 9494341 | case-insensitive mention | `hermes` |
| 4623 | 9494709 | case-insensitive mention | `hermes` |
| 4623 | 9494987 | case-insensitive mention | `hermes` |
| 4623 | 9495585 | case-insensitive mention | `hermes` |
| 4623 | 9497696 | case-insensitive mention | `hermes` |
| 4623 | 9498584 | case-insensitive mention | `hermes` |
| 4623 | 9499429 | case-insensitive mention | `hermes` |
| 4623 | 9500137 | case-insensitive mention | `hermes` |
| 4627 | 9507643 | case-insensitive mention | `hermes` |
| 4627 | 9507659 | case-insensitive mention | `hermes` |
| 4627 | 9507750 | case-insensitive mention | `hermes` |
| 4629 | 9510010 | case-insensitive mention | `hermes` |
| 4629 | 9510026 | case-insensitive mention | `hermes` |

Offsets are byte positions in the bundle, stable for this exact download;
`references.json` carries the full context around each one.
