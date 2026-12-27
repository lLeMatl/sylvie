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
| 3353 | 4375556 | case-insensitive mention | `hermes` |
| 3353 | 4379753 | case-insensitive mention | `hermes` |
| 3353 | 4382898 | case-insensitive mention | `hermes` |
| 3353 | 4384120 | case-insensitive mention | `hermes` |
| 3353 | 4384935 | case-insensitive mention | `hermes` |
| 3353 | 4386190 | case-insensitive mention | `hermes` |
| 3555 | 7298641 | case-insensitive mention | `hermes` |
| 3555 | 7298652 | case-insensitive mention | `hermes` |
| 3555 | 7299236 | case-insensitive mention | `hermes` |
| 3922 | 7856966 | case-insensitive mention | `Hermes` |
| 3924 | 7857022 | case-insensitive mention | `hermes` |
| 3924 | 7857022 | model id | `hermes-4-405b\` **Strategy:** Hermes models are alrea` |
| 3925 | 7857052 | case-insensitive mention | `Hermes` |
| 3936 | 7858330 | case-insensitive mention | `Hermes` |
| 3940 | 7858431 | case-insensitive mention | `hermes` |
| 3940 | 7858431 | config file | `hermes/config.yaml` |
| 3954 | 7858709 | ephemeral prompt | `HERMES_EPHEMERAL_SYSTEM_PROMPT=` |
| 3955 | 7858777 | case-insensitive mention | `hermes` |
| 3961 | 7858886 | home env | `HERMES_HOME` |
| 3961 | 7858923 | case-insensitive mention | `hermes` |
| 3973 | 7861323 | case-insensitive mention | `Hermes` |
| 3973 | 7862208 | case-insensitive mention | `Hermes` |
| 4014 | 7865922 | case-insensitive mention | `Hermes` |
| 4014 | 7870173 | active skill lookup | `async function activeHermesSkills(){return(await listSkills()).filter(s4=>s4.status==="active").flatMap(s4=>HERMES_SKILL` |
| 4014 | 7870194 | case-insensitive mention | `Hermes` |
| 4014 | 7870281 | skills env | `HERMES_SKILLS.get(s4.name` |
| 4022 | 7878026 | skills env | `HERMES_SKILLS` |
| 4022 | 7881536 | case-insensitive mention | `Hermes` |
| 4022 | 7881933 | case-insensitive mention | `Hermes` |
| 4022 | 7881968 | case-insensitive mention | `hermes` |
| 4022 | 7882238 | case-insensitive mention | `Hermes` |
| 4022 | 7882609 | case-insensitive mention | `Hermes` |
| 4022 | 7883166 | case-insensitive mention | `Hermes` |
| 4022 | 7883201 | case-insensitive mention | `hermes` |
| 4022 | 7883353 | case-insensitive mention | `Hermes` |
| 4022 | 7883554 | case-insensitive mention | `Hermes` |
| 4022 | 7883899 | case-insensitive mention | `Hermes` |
| 4022 | 7884630 | case-insensitive mention | `Hermes` |
| 4022 | 7913774 | skill map | `HERMES_SKILLS=new Map([["obliteratus","mlops/obliteratus"],["godmode","security/godmode"]])` |
| 4022 | 7913774 | skills env | `HERMES_SKILLS=new Map([[` |
| 4564 | 9348203 | case-insensitive mention | `hermes` |
| 4564 | 9348685 | case-insensitive mention | `hermes` |
| 4566 | 9350340 | case-insensitive mention | `hermes` |
| 4566 | 9351561 | ACP launch block | `function acpLaunch(id2,m10,model,hermesSkills=[],home=engineHome(id2)){let env4=baseEnv(home);if(model&&(env4.SYLVIE_ENG` |
| 4566 | 9351594 | case-insensitive mention | `hermes` |
| 4566 | 9351714 | case-insensitive mention | `hermes` |
| 4566 | 9351795 | case-insensitive mention | `hermes` |
| 4566 | 9351862 | home env | `HERMES_HOME` |
| 4566 | 9351879 | home env | `HERMES_HOME=process.env.SYLVIE_HERMES_HOME` |
| 4566 | 9351954 | case-insensitive mention | `Hermes` |
| 4566 | 9351982 | home env | `HERMES_HOME=home` |
| 4566 | 9352130 | case-insensitive mention | `hermes` |
| 4566 | 9352173 | case-insensitive mention | `hermes` |
| 4566 | 9355384 | case-insensitive mention | `hermes` |
| 4566 | 9355384 | engine registry entry | `hermes:{id:"hermes",name:"Hermes Agent",summary:"general-purpose agent with skills, memory and a rich toolset",protocol:` |
| 4566 | 9355391 | engine metadata | `{id:"hermes",name:"Hermes Agent",summary:"general-purpose agent with skills, memory and a rich toolset",protocol:"acp",a` |
| 4566 | 9355396 | case-insensitive mention | `hermes` |
| 4566 | 9355410 | case-insensitive mention | `Hermes` |
| 4566 | 9355581 | vendor path | `agents/hermes-agent` |
| 4566 | 9355588 | case-insensitive mention | `hermes` |
| 4566 | 9355617 | python env | `HERMES_PYTHON` |
| 4566 | 9358112 | case-insensitive mention | `hermes` |
| 4578 | 9372511 | case-insensitive mention | `hermes` |
| 4578 | 9375536 | case-insensitive mention | `hermes` |
| 4578 | 9375566 | home env | `HERMES_HOME` |
| 4578 | 9375860 | case-insensitive mention | `hermes` |
| 4578 | 9375880 | case-insensitive mention | `Hermes` |
| 4578 | 9376367 | case-insensitive mention | `hermes` |
| 4578 | 9376394 | case-insensitive mention | `hermes` |
| 4578 | 9376406 | case-insensitive mention | `hermes` |
| 4578 | 9376432 | case-insensitive mention | `Hermes` |
| 4578 | 9376494 | case-insensitive mention | `hermes` |
| 4578 | 9376542 | case-insensitive mention | `hermes` |
| 4578 | 9376557 | case-insensitive mention | `hermes` |
| 4578 | 9377909 | case-insensitive mention | `hermes` |
| 4581 | 9378099 | case-insensitive mention | `hermes` |
| 4581 | 9383011 | case-insensitive mention | `Hermes` |
| 4581 | 9384641 | case-insensitive mention | `hermes` |
| 4619 | 9479062 | case-insensitive mention | `hermes` |
| 4619 | 9479082 | case-insensitive mention | `Hermes` |
| 4619 | 9479128 | case-insensitive mention | `hermes` |
| 4619 | 9490789 | case-insensitive mention | `hermes` |
| 4619 | 9491223 | case-insensitive mention | `hermes` |
| 4619 | 9491438 | case-insensitive mention | `hermes` |
| 4619 | 9491585 | case-insensitive mention | `hermes` |
| 4619 | 9491805 | case-insensitive mention | `hermes` |
| 4619 | 9492563 | case-insensitive mention | `hermes` |
| 4619 | 9493046 | case-insensitive mention | `hermes` |
| 4619 | 9493764 | case-insensitive mention | `hermes` |
| 4619 | 9494182 | case-insensitive mention | `hermes` |
| 4619 | 9494550 | case-insensitive mention | `hermes` |
| 4619 | 9494828 | case-insensitive mention | `hermes` |
| 4619 | 9495426 | case-insensitive mention | `hermes` |
| 4619 | 9497537 | case-insensitive mention | `hermes` |
| 4619 | 9498425 | case-insensitive mention | `hermes` |
| 4619 | 9499270 | case-insensitive mention | `hermes` |
| 4619 | 9499978 | case-insensitive mention | `hermes` |
| 4623 | 9507484 | case-insensitive mention | `hermes` |
| 4623 | 9507500 | case-insensitive mention | `hermes` |
| 4623 | 9507591 | case-insensitive mention | `hermes` |
| 4625 | 9509851 | case-insensitive mention | `hermes` |
| 4625 | 9509867 | case-insensitive mention | `hermes` |

Offsets are byte positions in the bundle, stable for this exact download;
`references.json` carries the full context around each one.
