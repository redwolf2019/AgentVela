import { useGT } from "gt-react";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
export function HistorySelect(props: {
  label: string;
  value: string;
  choices: readonly { value: string; label: string }[];
  container: HTMLElement;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <SelectTrigger size="sm" aria-label={props.label}>
        <SelectValue>{props.choices.find((item) => item.value === props.value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup container={props.container}>
        {props.choices.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function HistoryNotice({ message, retry }: { message: string; retry?: () => void }) {
  const gt = useGT();
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground"
    >
      <span>{message}</span>
      {retry ? (
        <Button size="sm" variant="outline" onClick={retry}>
          {gt("Retry")}
        </Button>
      ) : null}
    </div>
  );
}
