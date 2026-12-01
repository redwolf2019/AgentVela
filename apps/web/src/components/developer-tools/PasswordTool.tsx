import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { password, validPasswordSettings, type CharacterGroup } from "./tools.logic";
import { useToolResult } from "./ToolFields";

const groups = ["upper", "lower", "digit", "symbol"] as const;
export function PasswordTool() {
  const gt = useGT();
  const [length, setLength] = useState("24");
  const [enabled, setEnabled] = useState<readonly CharacterGroup[]>(groups);
  const result = useToolResult();
  return (
    <>
      <label className="grid gap-1 text-sm">
        {gt("Password length (8–128)")}
        <Input
          type="number"
          min={8}
          max={128}
          value={length}
          onChange={(event) => {
            setLength(event.target.value);
            result.clear();
          }}
        />
      </label>
      <CharacterGroups
        enabled={enabled}
        onChange={(next) => {
          setEnabled(next);
          result.clear();
        }}
      />
      <div>
        <Button
          size="sm"
          disabled={!validPasswordSettings(Number(length), enabled)}
          onClick={() =>
            result.run(
              () => password(Number(length), enabled),
              () => gt("Secure randomness is unavailable."),
            )
          }
        >
          {gt("Generate password")}
        </Button>
      </div>
      {result.output}
    </>
  );
}

function CharacterGroups({
  enabled,
  onChange,
}: {
  enabled: readonly CharacterGroup[];
  onChange: (next: readonly CharacterGroup[]) => void;
}) {
  const gt = useGT();
  const names = [gt("Uppercase"), gt("Lowercase"), gt("Digits"), gt("Symbols")];
  return (
    <div className="grid grid-cols-2 gap-3">
      {groups.map((group, index) => (
        <label key={group} className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={enabled.includes(group)}
            onCheckedChange={(checked) => {
              onChange(checked ? [...enabled, group] : enabled.filter((value) => value !== group));
            }}
          />
          {names[index]}
        </label>
      ))}
    </div>
  );
}
