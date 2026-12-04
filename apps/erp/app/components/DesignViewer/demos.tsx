// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  ActionMenu,
  Alert,
  AlertDescription,
  AlertTitle,
  AnnouncementBar,
  Avatar,
  AvatarGroup,
  AvatarGroupList,
  AvatarOverflowIndicator,
  Badge,
  BadgeCloseButton,
  BarProgress,
  BottomSheet,
  BottomSheetBody,
  BottomSheetContent,
  BottomSheetFooter,
  BottomSheetHeader,
  BottomSheetTitle,
  Button,
  CarbonPulse,
  Card,
  CardAttribute,
  CardAttributeLabel,
  CardAttributes,
  CardAttributeValue,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  ChoiceCardGroup,
  type ChoiceCardOption,
  ChoiceSelect,
  type ChoiceSelectOption,
  CodeBlock,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ColorPicker,
  Combobox,
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  Copy,
  Count,
  CreatableCombobox,
  CreatableMultiSelect,
  Calendar,
  DatePicker,
  DateRangePicker,
  DateTime,
  DateTimePicker,
  DisabledReason,
  DockBar,
  DockFinder,
  DockFinderGroup,
  DockFinderItem,
  DockItem,
  DockMenuSection,
  DockSeparator,
  DockSwitcher,
  dockMenuRowClassName,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuIcon,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Enumerable,
  EnumerableAsText,
  ErrorReason,
  File,
  FormControl,
  FormErrorMessage,
  FormHelperText,
  FormLabel,
  getDisabledReason,
  Heading,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  HStack,
  HTML,
  IconButton,
  ImageZoomViewer,
  InlineTrigger,
  Input,
  InputGroup,
  InputLeftAddon,
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
  type InspectionParameter,
  InspectionPlanInstructions,
  InspectionPlanParameters,
  InspectionPlanTabs,
  type InspectionPlanTab,
  InputRightElement,
  ItarDisclosure,
  ItarLoginDisclaimer,
  Kbd,
  Label,
  LabelWithHelp,
  Loading,
  MENU_ITEM_SHORTCUTS,
  Menu,
  Menubar,
  MenubarItem,
  MenuIcon,
  MenuItem,
  MenuSeparator,
  Modal,
  ModalBody,
  ModalCard,
  ModalCardBody,
  ModalCardContent,
  ModalCardDescription,
  ModalCardFooter,
  ModalCardHeader,
  ModalCardProvider,
  ModalCardTitle,
  ModalContent,
  ModalDescription,
  ModalDrawer,
  ModalDrawerBody,
  ModalDrawerContent,
  ModalDrawerDescription,
  ModalDrawerFooter,
  ModalDrawerHeader,
  ModalDrawerProvider,
  ModalDrawerTitle,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  MultiSelect,
  NavRail,
  NavRailDivider,
  NavRailGroup,
  NavRailItem,
  NavRailSwitcher,
  NavSheet,
  NonNettableBadge,
  NumberDecrementStepper,
  NumberField,
  NumberIncrementStepper,
  NumberInput,
  NumberInputGroup,
  NumberInputStepper,
  Paragraph,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverFooter,
  PopoverHeader,
  PopoverTrigger,
  Progress,
  PulsingDot,
  RadioGroup,
  RadioGroupButton,
  RadioGroupItem,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  ScrollArea,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Separator,
  SHORTCUTS,
  ShortcutHelpKeys,
  ShortcutKey,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SignaturePad,
  type SignaturePadHandle,
  ClientOnly,
  Skeleton,
  Slider,
  Spinner,
  SplitButton,
  Status,
  Subheading,
  Switch,
  TabBar,
  TabBarItem,
  Table,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tbody,
  Td,
  Textarea,
  TimeCombobox,
  TimePicker,
  TextShimmer,
  Th,
  Thead,
  toast,
  toastError,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Tr,
  TrackedEntityPicker,
  TruncatedTooltipText,
  TVColorBars,
  useDisclosure,
  VStack,
  cn
} from "@carbon/react";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious
} from "@carbon/react/Carousel";
import type { ChartConfig } from "@carbon/react/Chart";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent
} from "@carbon/react/Chart";
import { Editor } from "@carbon/react/Editor";
import {
  ErrorScreen,
  MagneticLink,
  StatusReadout
} from "@carbon/react/ErrorBoundary";
import { FunnelChart } from "@carbon/react/FunnelChart";
import { GeneratedAvatarPreview } from "@carbon/react/GeneratedAvatar";
import { RichText, useRichText } from "@carbon/react/RichText";
import type { VariableTextPart } from "@carbon/react/VariableText";
import { VariableText } from "@carbon/react/VariableText";
import {
  type WeekHoursRow,
  WeekHoursChart,
  weekHoursTones
} from "@carbon/react/WeekHours";
import { INPUT_FORMAT, moneyFormatOptions } from "@carbon/utils";
import { parseDate, parseDateTime, Time } from "@internationalized/date";
import { Trans, useLingui } from "@lingui/react/macro";
import type { DateValue, TimeValue } from "@react-types/datepicker";
import type { RangeValue } from "@react-types/shared";
import type { JSONContent } from "@tiptap/react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import {
  LuBuilding2,
  LuChevronDown,
  LuChevronRight,
  LuChevronUp,
  LuCircleAlert,
  LuCircleCheck,
  LuCopy,
  LuDownload,
  LuFileText,
  LuHouse,
  LuInbox,
  LuInfo,
  LuPencil,
  LuPlus,
  LuReceipt,
  LuSearch,
  LuShoppingCart,
  LuStar,
  LuTrash2,
  LuTriangleAlert,
  LuTruck,
  LuUsers
} from "react-icons/lu";
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts";
import type { DemoFile } from "./catalog";

const noop = () => undefined;
const CUSTOMER = "Aceros del Norte";
const ORDER_ID = "SO-000123";
// Sample amounts in the company currency, through the named money kind.
const mxn = new Intl.NumberFormat(
  "es-MX",
  moneyFormatOptions(2, { currency: "MXN" })
);

function Row({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>
      {children}
    </div>
  );
}

function Stack({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      {children}
    </div>
  );
}

function Cell({
  caption,
  fill,
  className,
  children
}: {
  caption: ReactNode;
  fill?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1",
        fill ? "w-full sm:w-56" : "items-start",
        className
      )}
    >
      <span className="text-xs text-muted-foreground">{caption}</span>
      {children}
    </div>
  );
}

function Frame({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border border-border bg-card p-3",
        className
      )}
    >
      {children}
    </div>
  );
}

function Unavailable() {
  return (
    <p className="text-sm text-muted-foreground">
      <Trans>Preview not available outside its screen</Trans>
    </p>
  );
}

function AccordionDemo() {
  return (
    <Accordion
      type="single"
      collapsible
      defaultValue="order"
      className="w-full max-w-md"
    >
      <AccordionItem value="order">
        <AccordionTrigger>
          <Trans>Sales order</Trans>
        </AccordionTrigger>
        <AccordionContent>
          {ORDER_ID} · {CUSTOMER}
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="quote">
        <AccordionTrigger>
          <Trans>Quote</Trans>
        </AccordionTrigger>
        <AccordionContent>{mxn.format(12450)}</AccordionContent>
      </AccordionItem>
      <AccordionItem value="invoice" disabled>
        <AccordionTrigger>
          <Trans>Invoice</Trans> (<Trans>Disabled</Trans>)
        </AccordionTrigger>
        <AccordionContent>{mxn.format(980)}</AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

function AcknowledgeDemo() {
  const disclosure = useDisclosure();
  return (
    <Stack>
      <ItarLoginDisclaimer />
      <Row>
        <Button variant="secondary" onClick={disclosure.onOpen}>
          <Trans>Open</Trans>
        </Button>
      </Row>
      <ItarDisclosure disclosure={disclosure} />
    </Stack>
  );
}

function ActionMenuItems() {
  return (
    <>
      <MenuItem>
        <MenuIcon icon={<LuPencil />} />
        <Trans>Edit</Trans>
      </MenuItem>
      <MenuItem>
        <MenuIcon icon={<LuCopy />} />
        <Trans>Duplicate</Trans>
      </MenuItem>
      <MenuSeparator />
      <MenuItem destructive>
        <MenuIcon icon={<LuTrash2 />} />
        <Trans>Delete</Trans>
      </MenuItem>
    </>
  );
}

function ActionMenuDemo() {
  const { t } = useLingui();
  return (
    <Row>
      <Cell caption={<Trans>Default</Trans>}>
        <ActionMenu label={t`Actions`}>
          <ActionMenuItems />
        </ActionMenu>
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>}>
        <ActionMenu label={t`Actions`} disabled>
          <ActionMenuItems />
        </ActionMenu>
      </Cell>
    </Row>
  );
}

function AlertDemo() {
  return (
    <Stack>
      <Alert>
        <LuFileText />
        <AlertTitle>
          <Trans>Default</Trans>
        </AlertTitle>
        <AlertDescription>
          <Trans>Sales order</Trans> {ORDER_ID}
        </AlertDescription>
      </Alert>
      <Alert variant="success">
        <LuCircleCheck />
        <AlertTitle>
          <Trans>Completed</Trans>
        </AlertTitle>
        <AlertDescription>
          <Trans>Invoice</Trans> {ORDER_ID}
        </AlertDescription>
      </Alert>
      <Alert variant="info">
        <LuInfo />
        <AlertTitle>
          <Trans>Pending</Trans>
        </AlertTitle>
        <AlertDescription>
          <Trans>Quote</Trans> {ORDER_ID}
        </AlertDescription>
      </Alert>
      <Alert variant="warning">
        <LuTriangleAlert />
        <AlertTitle>
          <Trans>Overdue</Trans>
        </AlertTitle>
        <AlertDescription>
          <Trans>Invoice</Trans> {ORDER_ID}
        </AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <LuCircleAlert />
        <AlertTitle>
          <Trans>Error</Trans>
        </AlertTitle>
        <AlertDescription>
          <Trans>Supplier</Trans> {CUSTOMER}
        </AlertDescription>
      </Alert>
    </Stack>
  );
}

function AnnouncementBarDemo() {
  const { t } = useLingui();
  return (
    <Stack>
      {(["info", "warning", "critical"] as const).map((severity) => (
        <AnnouncementBar
          key={severity}
          userId="design-viewer"
          dismissLabel={t`Close`}
          defaultLinkLabel={t`Open`}
          announcement={{
            id: `design-viewer-${severity}`,
            message: t`Invoice overdue`,
            severity,
            href: severity === "info" ? "https://carbon.ms" : undefined,
            dismissible: false
          }}
        />
      ))}
    </Stack>
  );
}

function AvatarDemo() {
  const sizes = ["xxs", "xs", "sm", "md", "lg", "xl"] as const;
  return (
    <Stack>
      <Row>
        {sizes.map((size) => (
          <Avatar key={size} size={size} name="María López" />
        ))}
      </Row>
      <AvatarGroup limit={3} size="md">
        <AvatarGroupList>
          <Avatar size="md" name="María López" />
          <Avatar size="md" name="Juan Pérez" />
          <Avatar size="md" name="Ana Torres" />
          <Avatar size="md" name="Luis Ramírez" />
          <Avatar size="md" name="Sofía Cruz" />
        </AvatarGroupList>
        <AvatarOverflowIndicator />
      </AvatarGroup>
    </Stack>
  );
}

function BadgeDemo() {
  const { t } = useLingui();
  const variants = [
    "default",
    "secondary",
    "destructive",
    "outline",
    "green",
    "yellow",
    "orange",
    "red",
    "blue",
    "gray",
    "purple"
  ] as const;
  return (
    <Stack>
      <Row>
        {variants.map((variant) => (
          <Badge key={variant} variant={variant}>
            {variant}
          </Badge>
        ))}
      </Row>
      <Row>
        <Badge variant="secondary">
          {CUSTOMER}
          <BadgeCloseButton aria-label={t`Delete`} onClick={noop} />
        </Badge>
      </Row>
    </Stack>
  );
}

function BarProgressDemo() {
  const { t } = useLingui();
  return (
    <Stack className="w-full max-w-md">
      <BarProgress progress={40} label={t`Sales order`} value="40%" />
      <BarProgress
        progress={100}
        label={t`Completed`}
        value="100%"
        activeClassName="bg-info"
      />
      <BarProgress
        progress={0}
        max={100}
        label={t`Pending`}
        segments={[
          { value: 40, className: "bg-success" },
          { value: 25, className: "bg-warning" },
          { value: 10, className: "bg-destructive" }
        ]}
      />
    </Stack>
  );
}

function BottomSheetDemo() {
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Trans>Open</Trans>
      </Button>
      <BottomSheet open={open} onOpenChange={setOpen}>
        <BottomSheetContent>
          <BottomSheetHeader>
            <BottomSheetTitle>
              <Trans>Sales order</Trans>
            </BottomSheetTitle>
          </BottomSheetHeader>
          <BottomSheetBody>
            {ORDER_ID} · {CUSTOMER}
          </BottomSheetBody>
          <BottomSheetFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              <Trans>Cancel</Trans>
            </Button>
            <Button onClick={() => setOpen(false)}>
              <Trans>Save</Trans>
            </Button>
          </BottomSheetFooter>
        </BottomSheetContent>
      </BottomSheet>
    </Row>
  );
}

function ButtonDemo() {
  const variants = [
    "primary",
    "secondary",
    "solid",
    "active",
    "destructive",
    "ghost",
    "outline",
    "link"
  ] as const;
  return (
    <Stack>
      <Row>
        {variants.map((variant) => (
          <Button key={variant} variant={variant}>
            <Trans>Save</Trans>
          </Button>
        ))}
      </Row>
      <Row>
        <Button size="sm">
          <Trans>Save</Trans>
        </Button>
        <Button size="md">
          <Trans>Save</Trans>
        </Button>
        <Button size="lg">
          <Trans>Save</Trans>
        </Button>
      </Row>
      <Row>
        <Button leftIcon={<LuPlus />}>
          <Trans>Sales order</Trans>
        </Button>
        <Button variant="secondary" rightIcon={<LuChevronRight />}>
          <Trans>Continue</Trans>
        </Button>
        <Button isDisabled>
          <Trans>Disabled</Trans>
        </Button>
        <Button isLoading>
          <Trans>Loading</Trans>
        </Button>
        <Button variant="secondary" isLoading>
          <Trans>Loading</Trans>
        </Button>
      </Row>
    </Stack>
  );
}

function CarbonPulseDemo() {
  const { t } = useLingui();
  return (
    <Row className="gap-6">
      <Cell caption={<Trans>Loading</Trans>}>
        <CarbonPulse size={48} label={t`Loading`} />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>}>
        <CarbonPulse size={48} label={t`Loading`} paused />
      </Cell>
    </Row>
  );
}

function CardDemo() {
  return (
    <Stack>
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>
            <Trans>Sales order</Trans> {ORDER_ID}
          </CardTitle>
          <CardDescription>{CUSTOMER}</CardDescription>
        </CardHeader>
        <CardContent>
          <CardAttributes>
            <CardAttribute>
              <CardAttributeLabel>
                <Trans>Customer</Trans>
              </CardAttributeLabel>
              <CardAttributeValue>{CUSTOMER}</CardAttributeValue>
            </CardAttribute>
            <CardAttribute>
              <CardAttributeLabel>
                <Trans>Total</Trans>
              </CardAttributeLabel>
              <CardAttributeValue>{mxn.format(12450)}</CardAttributeValue>
            </CardAttribute>
          </CardAttributes>
        </CardContent>
        <CardFooter>
          <Button variant="secondary">
            <Trans>Cancel</Trans>
          </Button>
          <Button>
            <Trans>Save</Trans>
          </Button>
        </CardFooter>
      </Card>
      <Card className="max-w-md" isCollapsible defaultCollapsed>
        <CardHeader>
          <CardTitle>
            <Trans>Quote</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>{mxn.format(980)}</CardContent>
      </Card>
    </Stack>
  );
}

function CarouselDemo() {
  return (
    <div className="mx-10 min-w-0 max-w-xs">
      <Carousel>
        <CarouselContent>
          {[1, 2, 3].map((n) => (
            <CarouselItem key={n}>
              <Frame className="flex h-24 items-center justify-center">
                <Trans>Sales order</Trans>&nbsp;{n}
              </Frame>
            </CarouselItem>
          ))}
        </CarouselContent>
        <CarouselPrevious />
        <CarouselNext />
      </Carousel>
    </div>
  );
}

const CHART_DATA = [
  { quarter: "T1", sales: 120000 },
  { quarter: "T2", sales: 180000 },
  { quarter: "T3", sales: 150000 },
  { quarter: "T4", sales: 220000 }
];

function ChartDemo() {
  const { t } = useLingui();
  const config: ChartConfig = {
    sales: { label: t`Sales`, color: "hsl(var(--primary))" }
  };
  return (
    <ChartContainer
      config={config}
      className="h-40 w-full max-w-md"
      aria-label={t`Sales`}
    >
      <BarChart data={CHART_DATA}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="quarter" tickLine={false} axisLine={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Bar dataKey="sales" fill="var(--color-sales)" radius={4} />
      </BarChart>
    </ChartContainer>
  );
}

function CheckboxDemo() {
  const { t } = useLingui();
  const [checked, setChecked] = useState(true);
  return (
    <Row className="gap-6">
      <Cell caption={<Trans>Default</Trans>}>
        <Checkbox aria-label={t`Default`} />
      </Cell>
      <Cell caption={<Trans>Active</Trans>}>
        <Checkbox
          aria-label={t`Active`}
          isChecked={checked}
          onCheckedChange={(v) => setChecked(v === true)}
        />
      </Cell>
      <Cell caption={<Trans>Pending</Trans>}>
        <Checkbox aria-label={t`Pending`} isIndeterminate />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>}>
        <Checkbox aria-label={t`Disabled`} disabled />
      </Cell>
      <Cell caption={<Trans>Error</Trans>}>
        <Checkbox aria-label={t`Error`} aria-invalid />
      </Cell>
    </Row>
  );
}

function ChoiceCardDemo() {
  const { t } = useLingui();
  const [value, setValue] = useState("quote");
  const options: ChoiceCardOption[] = [
    {
      value: "quote",
      title: t`Quote`,
      description: CUSTOMER,
      icon: <LuFileText />
    },
    {
      value: "order",
      title: t`Sales order`,
      description: ORDER_ID,
      icon: <LuShoppingCart />
    },
    {
      value: "invoice",
      title: t`Invoice`,
      icon: <LuReceipt />,
      disabled: true
    }
  ];
  return (
    <ChoiceCardGroup
      label={t`Customer`}
      value={value}
      onChange={setValue}
      options={options}
      className="max-w-md"
    />
  );
}

function ChoiceSelectDemo() {
  const { t } = useLingui();
  const [one, setOne] = useState("quote");
  const [many, setMany] = useState<string[]>(["quote"]);
  const options: ChoiceSelectOption[] = [
    { value: "quote", title: t`Quote`, description: ORDER_ID },
    { value: "order", title: t`Sales order`, description: CUSTOMER },
    { value: "invoice", title: t`Invoice`, disabled: true }
  ];
  return (
    <Row>
      <Cell caption={<Trans>Default</Trans>} fill>
        <ChoiceSelect
          value={one}
          onChange={setOne}
          options={options}
          aria-label={t`Quote`}
        />
      </Cell>
      <Cell caption={<Trans>Pending</Trans>} fill>
        <ChoiceSelect
          multiple
          value={many}
          onChange={setMany}
          options={options}
          aria-label={t`Sales order`}
        />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>} fill>
        <ChoiceSelect
          disabled
          value={one}
          onChange={setOne}
          options={options}
          aria-label={t`Quote`}
        />
      </Cell>
    </Row>
  );
}

function CodeBlockDemo() {
  return (
    <Stack className="max-w-md">
      <CodeBlock className="language-bash">{"pnpm install"}</CodeBlock>
      <CodeBlock className="language-tsx" showCopy={false}>
        {"const total = items.reduce((sum, item) => sum + item.price, 0);"}
      </CodeBlock>
    </Stack>
  );
}

function CollapsibleDemo() {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="max-w-sm">
      <CollapsibleTrigger asChild>
        <Button variant="secondary">
          {open ? <Trans>Close</Trans> : <Trans>Open</Trans>}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Frame className="mt-2">
          {ORDER_ID} · {CUSTOMER}
        </Frame>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ColorPickerDemo() {
  const { t } = useLingui();
  const [color, setColor] = useState("");
  return (
    <ColorPicker
      value={color}
      onChange={setColor}
      label={t`Customer`}
      placeholder={t`Default`}
    />
  );
}

const CUSTOMERS = [
  { value: "aceros", label: "Aceros del Norte" },
  { value: "maya", label: "Grupo Industrial Maya" },
  { value: "bajio", label: "Manufacturas del Bajío" }
];

function ComboboxDemo() {
  const { t } = useLingui();
  const [value, setValue] = useState("aceros");
  const [empty, setEmpty] = useState("");
  return (
    <Row>
      <Cell caption={<Trans>Default</Trans>} fill>
        <Combobox
          options={CUSTOMERS}
          value={empty}
          onChange={setEmpty}
          placeholder={t`Customer`}
          isClearable
        />
      </Cell>
      <Cell caption={<Trans>Active</Trans>} fill>
        <Combobox
          options={CUSTOMERS}
          value={value}
          onChange={setValue}
          placeholder={t`Customer`}
          size="sm"
        />
      </Cell>
      <Cell caption={<Trans>Loading</Trans>} fill>
        <Combobox options={[]} isLoading placeholder={t`Customer`} />
      </Cell>
      <Cell caption={<Trans>Read only</Trans>} fill>
        <Combobox
          options={CUSTOMERS}
          value="maya"
          isReadOnly
          placeholder={t`Customer`}
        />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>} fill>
        <Combobox
          options={CUSTOMERS}
          value="maya"
          disabled
          placeholder={t`Customer`}
        />
      </Cell>
      <Cell caption={<Trans>Error</Trans>} fill>
        <FormControl isInvalid>
          <Combobox options={CUSTOMERS} placeholder={t`Customer`} />
          <FormErrorMessage>
            <Trans>Required</Trans>
          </FormErrorMessage>
        </FormControl>
      </Cell>
    </Row>
  );
}

function CommandDemo() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const body = (
    <>
      <CommandInput placeholder={t`Search`} />
      <CommandList>
        <CommandEmpty>
          <Trans>Preview not available outside its screen</Trans>
        </CommandEmpty>
        <CommandGroup heading={t`Sales order`}>
          <CommandItem onSelect={() => setOpen(false)}>
            <LuFileText className="mr-2 size-4" />
            <Trans>Quote</Trans>
            <CommandShortcut>N</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={() => setOpen(false)}>
            <LuUsers className="mr-2 size-4" />
            <Trans>Customer</Trans>
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t`Supplier`}>
          <CommandItem onSelect={() => setOpen(false)}>
            <LuTruck className="mr-2 size-4" />
            <Trans>Supplier</Trans>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </>
  );
  return (
    <Stack>
      <Row>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          <Trans>Search</Trans>
        </Button>
      </Row>
      <Command className="max-w-sm rounded-lg border border-border">
        {body}
      </Command>
      <CommandDialog open={open} onOpenChange={setOpen} title={t`Search`}>
        {body}
      </CommandDialog>
    </Stack>
  );
}

function CopyDemo() {
  return (
    <Row>
      <Copy text={ORDER_ID} size="sm" />
      <Copy text={ORDER_ID} size="md" variant="ghost" withTextInTooltip />
      <Copy text={ORDER_ID} size="lg" />
    </Row>
  );
}

function CountDemo() {
  return (
    <Row>
      <Count count={0} />
      <Count count={7} />
      <Count count={42} />
      <Count count={250} />
    </Row>
  );
}

function CreatableComboboxDemo() {
  const { t } = useLingui();
  const [options, setOptions] = useState(CUSTOMERS);
  const [value, setValue] = useState("");
  return (
    <Cell caption={<Trans>Customer</Trans>} fill>
      <CreatableCombobox
        options={options}
        value={value}
        onChange={setValue}
        placeholder={t`Customer`}
        onCreateOption={(input) => {
          setOptions((o) => [...o, { value: input, label: input }]);
          setValue(input);
        }}
      />
    </Cell>
  );
}

function CreatableMultiSelectDemo() {
  const { t } = useLingui();
  const [options, setOptions] = useState(CUSTOMERS);
  const [value, setValue] = useState<string[]>(["aceros"]);
  return (
    <Cell caption={<Trans>Customer</Trans>} fill>
      <CreatableMultiSelect
        options={options}
        value={value}
        onChange={setValue}
        placeholder={t`Customer`}
        onCreateOption={(input) => {
          setOptions((o) => [...o, { value: input, label: input }]);
          setValue((v) => [...v, input]);
        }}
      />
    </Cell>
  );
}

function DateDemo() {
  const { t } = useLingui();
  const [day, setDay] = useState<DateValue | null>(parseDate("2026-12-02"));
  const [range, setRange] = useState<RangeValue<DateValue> | null>({
    start: parseDate("2026-12-01"),
    end: parseDate("2026-12-05")
  });
  const [stamp, setStamp] = useState<DateValue | null>(
    parseDateTime("2026-12-02T09:30")
  );
  const [time, setTime] = useState<TimeValue | null>(new Time(9, 30));
  return (
    <Stack>
      <Calendar aria-label={t`Date`} value={day} onChange={(v) => setDay(v)} />
      <Row>
        <Cell caption={<Trans>Default</Trans>} fill>
          <DatePicker
            aria-label={t`Date`}
            value={parseDate("2026-12-02")}
            onChange={noop}
          />
        </Cell>
        <Cell caption={<Trans>Disabled</Trans>} fill>
          <DatePicker
            aria-label={t`Date`}
            value={parseDate("2026-12-02")}
            isDisabled
          />
        </Cell>
        <Cell caption={<Trans>Error</Trans>} fill>
          <DatePicker aria-label={t`Date`} isInvalid />
        </Cell>
      </Row>
      <Cell caption={<Trans>Date</Trans>} fill className="sm:w-80">
        <DateRangePicker
          aria-label={t`Date`}
          value={range}
          onChange={setRange}
        />
      </Cell>
      <Cell caption={<Trans>Date</Trans>} fill className="sm:w-80">
        <DateTimePicker
          aria-label={t`Date`}
          value={stamp}
          onChange={setStamp}
        />
      </Cell>
      <Row>
        <Cell caption={<Trans>Time</Trans>} fill>
          <TimeCombobox
            aria-label={t`Time`}
            value={time}
            onChange={(v) => setTime(v)}
          />
        </Cell>
        <Cell caption={<Trans>Time</Trans>} fill>
          <TimePicker aria-label={t`Time`} defaultValue={new Time(14, 0)} />
        </Cell>
      </Row>
    </Stack>
  );
}

function DateTimeDemo() {
  const value = "2026-11-30T15:30:00Z";
  return (
    <Row className="gap-6">
      <DateTime value={value} variant="relative" />
      <DateTime value={value} variant="absolute" />
      <DateTime value={value} variant="time" />
      <DateTime
        value="2026-11-30"
        variant="date"
        companyTimeZone="America/Mexico_City"
      />
      <DateTime value={null} fallback={<Trans>Pending</Trans>} />
    </Row>
  );
}

function DisabledReasonDemo() {
  const { t } = useLingui();
  const reason = getDisabledReason([
    [true, t`Sales order`],
    [false, t`Invoice`]
  ]);
  return (
    <Row>
      <DisabledReason reason={reason}>
        <Button isDisabled>
          <Trans>Save</Trans>
        </Button>
      </DisabledReason>
      <DisabledReason>
        <Button>
          <Trans>Save</Trans>
        </Button>
      </DisabledReason>
    </Row>
  );
}

function DockDemo() {
  const { t } = useLingui();
  const [finder, setFinder] = useState(false);
  return (
    <Stack>
      <DockBar className="max-w-full">
        <DockSwitcher
          icon={<LuBuilding2 />}
          label={CUSTOMER}
          switchLabel={t`Customer`}
          onSwitch={() => setFinder(true)}
        />
        <DockSeparator />
        <DockItem icon={<LuHouse />} aria-label={t`Sales order`} />
        <DockItem
          icon={<LuInbox />}
          aria-label={t`Invoice`}
          label={t`Invoice`}
        />
        <DockItem icon={<LuSearch />} aria-label={t`Search`} />
      </DockBar>
      <Frame className="max-w-xs p-0">
        <DockMenuSection>
          <button
            type="button"
            aria-current="page"
            className={dockMenuRowClassName}
          >
            <LuHouse />
            <Trans>Sales order</Trans>
          </button>
          <button type="button" className={dockMenuRowClassName}>
            <LuUsers />
            <Trans>Customer</Trans>
          </button>
        </DockMenuSection>
      </Frame>
      {finder ? (
        <DockFinder
          placeholder={t`Search`}
          closeLabel={t`Close`}
          emptyLabel={<Trans>Preview not available outside its screen</Trans>}
          onClose={() => setFinder(false)}
        >
          <DockFinderGroup heading={<Trans>Customer</Trans>}>
            <DockFinderItem
              value={CUSTOMER}
              label={CUSTOMER}
              isCurrent
              onSelect={() => setFinder(false)}
            />
            <DockFinderItem
              value="Grupo Industrial Maya"
              label="Grupo Industrial Maya"
              onSelect={() => setFinder(false)}
            />
          </DockFinderGroup>
        </DockFinder>
      ) : null}
    </Stack>
  );
}

function DrawerDemo() {
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Trans>Open</Trans>
      </Button>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent size="sm">
          <DrawerHeader>
            <DrawerTitle>
              <Trans>Sales order</Trans>
            </DrawerTitle>
            <DrawerDescription>{ORDER_ID}</DrawerDescription>
          </DrawerHeader>
          <DrawerBody>{CUSTOMER}</DrawerBody>
          <DrawerFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              <Trans>Cancel</Trans>
            </Button>
            <Button onClick={() => setOpen(false)}>
              <Trans>Save</Trans>
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </Row>
  );
}

function DropdownMenuBody() {
  const [checked, setChecked] = useState(true);
  const [radio, setRadio] = useState("quote");
  return (
    <DropdownMenuContent className="min-w-56">
      <DropdownMenuLabel>
        <Trans>Sales order</Trans>
      </DropdownMenuLabel>
      <DropdownMenuItem shortcut={MENU_ITEM_SHORTCUTS.edit}>
        <DropdownMenuIcon icon={<LuPencil />} />
        <Trans>Edit</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem disabled>
        <DropdownMenuIcon icon={<LuDownload />} />
        <Trans>Download</Trans>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem checked={checked} onCheckedChange={setChecked}>
        <Trans>Active</Trans>
      </DropdownMenuCheckboxItem>
      <DropdownMenuRadioGroup value={radio} onValueChange={setRadio}>
        <DropdownMenuRadioItem value="quote">
          <Trans>Quote</Trans>
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="order">
          <Trans>Sales order</Trans>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Trans>Invoice</Trans>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuItem>
            <Trans>Duplicate</Trans>
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuItem destructive>
        <DropdownMenuIcon icon={<LuTrash2 />} />
        <Trans>Delete</Trans>
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

function DropdownDemo() {
  return (
    <Row>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary">
            <Trans>Sales order</Trans>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuBody />
      </DropdownMenu>
    </Row>
  );
}

function MenuDemo() {
  return (
    <Row>
      <Menu type="dropdown">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">
              <Trans>Open</Trans>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-48">
            <ActionMenuItems />
          </DropdownMenuContent>
        </DropdownMenu>
      </Menu>
      <Menu type="context">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className="flex h-16 min-w-0 flex-1 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground sm:max-w-56">
              {ORDER_ID}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-48">
            <ActionMenuItems />
          </ContextMenuContent>
        </ContextMenu>
      </Menu>
    </Row>
  );
}

function MenuSheetDemo() {
  return (
    <Stack>
      <p className="text-xs text-muted-foreground">
        <Trans>Sales order</Trans>
      </p>
      <DropdownDemo />
    </Stack>
  );
}

function EditorDemo() {
  const { t } = useLingui();
  const [, setDoc] = useState<JSONContent | null>(null);
  return (
    <Frame className="max-w-xl">
      <Editor
        label={t`Sales order`}
        toolbar
        disableFileUpload
        initialValue={{
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: `${t`Sales order`} ${ORDER_ID}` }]
            }
          ]
        }}
        onChange={setDoc}
      />
    </Frame>
  );
}

function EnumerableDemo() {
  const { t } = useLingui();
  return (
    <Row>
      <Enumerable value={t`Pending`} />
      <Enumerable value={t`Completed`} color="green" />
      <Enumerable value={t`Overdue`} color="orange" />
      <Enumerable value={t`Rejected`} color="red" />
      <Enumerable value={t`In progress`} color="blue" />
      <EnumerableAsText value={true}>
        <Enumerable value={t`Completed`} />
      </EnumerableAsText>
    </Row>
  );
}

function ErrorBoundaryDemo() {
  const { t } = useLingui();
  return (
    <Stack>
      <div className="max-h-96 min-w-0 overflow-auto rounded-lg border border-border">
        <ErrorScreen
          code="404"
          eyebrow={t`Error`}
          title={t`Not found`}
          message={`${t`Sales order`} ${ORDER_ID}`}
          logLines={[ORDER_ID, CUSTOMER]}
          highlightIndex={1}
          requestId="req-000123"
          actions={[
            { label: t`Continue`, onClick: noop },
            { label: t`Cancel`, onClick: noop, variant: "ghost" }
          ]}
        />
      </div>
      <Row>
        <MagneticLink onClick={noop}>
          <Trans>Continue</Trans>
        </MagneticLink>
        <MagneticLink onClick={noop} variant="ghost">
          <Trans>Cancel</Trans>
        </MagneticLink>
      </Row>
      <StatusReadout lines={[ORDER_ID, CUSTOMER]} highlightIndex={0} />
    </Stack>
  );
}

function ErrorReasonDemo() {
  const { t } = useLingui();
  return (
    <Stack>
      <p className="text-sm">
        <ErrorReason
          reason={{ code: "duplicate", values: { columns: t`Customer` } }}
        />
      </p>
      <p className="text-sm">
        <ErrorReason reason={{ code: "forbidden", values: {} }} />
      </p>
      <Row>
        <Button
          variant="destructive"
          onClick={() => toastError(t`Sales order`)}
        >
          <Trans>Error</Trans>
        </Button>
      </Row>
    </Stack>
  );
}

function FileDemo() {
  return (
    <Row>
      <File accept=".pdf" onChange={async () => undefined}>
        <Trans>Upload</Trans>
      </File>
      <File isDisabled onChange={async () => undefined}>
        <Trans>Upload</Trans>
      </File>
    </Row>
  );
}

function FormDemo() {
  const { t } = useLingui();
  return (
    <Row className="items-start">
      <FormControl className="w-full sm:w-56" isRequired>
        <FormLabel>
          <Trans>Customer</Trans>
        </FormLabel>
        <Input placeholder={t`Customer`} />
        <FormHelperText>
          <Trans>Required</Trans>
        </FormHelperText>
      </FormControl>
      <FormControl className="w-full sm:w-56" isInvalid>
        <FormLabel>
          <Trans>Supplier</Trans>
        </FormLabel>
        <Input placeholder={t`Supplier`} />
        <FormErrorMessage>
          <Trans>Error</Trans>
        </FormErrorMessage>
      </FormControl>
      <FormControl className="w-full sm:w-56" isDisabled>
        <FormLabel>
          <Trans>Invoice</Trans>
        </FormLabel>
        <Input placeholder={t`Invoice`} />
      </FormControl>
    </Row>
  );
}

function FunnelChartDemo() {
  const { t } = useLingui();
  return (
    <FunnelChart
      className="h-64 w-full max-w-xl"
      currencyFormatter={mxn}
      numberFormatter={new Intl.NumberFormat("es-MX")}
      steps={[
        {
          id: "quote",
          label: t`Quote`,
          value: 120,
          additionalValue: 1200000,
          colorClassName: "text-primary"
        },
        {
          id: "order",
          label: t`Sales order`,
          value: 80,
          additionalValue: 850000,
          colorClassName: "text-info"
        },
        {
          id: "invoice",
          label: t`Invoice`,
          value: 55,
          additionalValue: 610000,
          colorClassName: "text-success"
        }
      ]}
    />
  );
}

function GeneratedAvatarDemo() {
  return (
    <Row>
      <GeneratedAvatarPreview value="dicebear:lorelei:cliente-1" size="sm" />
      <GeneratedAvatarPreview value="dicebear:lorelei:cliente-2" size="md" />
      <GeneratedAvatarPreview
        value="dicebear:pixel-art:proveedor-1"
        size="lg"
      />
    </Row>
  );
}

function HeadingDemo() {
  return (
    <Stack>
      {(["display", "h1", "h2", "h3", "h4"] as const).map((size) => (
        <Heading key={size} size={size}>
          <Trans>Sales order</Trans>
        </Heading>
      ))}
    </Stack>
  );
}

function HoverCardDemo() {
  return (
    <Row>
      <HoverCard>
        <HoverCardTrigger asChild>
          <Button variant="link">{CUSTOMER}</Button>
        </HoverCardTrigger>
        <HoverCardContent>
          <Stack className="gap-1">
            <span className="text-sm font-medium">{CUSTOMER}</span>
            <span className="text-xs text-muted-foreground">
              <Trans>Customer</Trans> · {mxn.format(12450)}
            </span>
          </Stack>
        </HoverCardContent>
      </HoverCard>
    </Row>
  );
}

function HStackDemo() {
  return (
    <HStack spacing={4}>
      <Badge variant="blue">
        <Trans>Quote</Trans>
      </Badge>
      <Badge variant="green">
        <Trans>Sales order</Trans>
      </Badge>
      <Badge variant="gray">
        <Trans>Invoice</Trans>
      </Badge>
    </HStack>
  );
}

function VStackDemo() {
  return (
    <VStack spacing={3} className="max-w-xs">
      <Frame className="w-full">
        <Trans>Quote</Trans>
      </Frame>
      <Frame className="w-full">
        <Trans>Sales order</Trans>
      </Frame>
      <Frame className="w-full">
        <Trans>Invoice</Trans>
      </Frame>
    </VStack>
  );
}

function HTMLDemo() {
  const { t } = useLingui();
  return (
    <HTML
      text={`<h3>${t`Sales order`} ${ORDER_ID}</h3><p><strong>${t`Customer`}</strong> ${CUSTOMER}</p><ul><li>${t`Quote`}</li><li>${t`Invoice`}</li></ul>`}
    />
  );
}

function IconButtonDemo() {
  const { t } = useLingui();
  const variants = ["primary", "secondary", "ghost", "destructive"] as const;
  return (
    <Stack>
      <Row>
        {variants.map((variant) => (
          <IconButton
            key={variant}
            variant={variant}
            aria-label={t`Edit`}
            icon={<LuPencil />}
          />
        ))}
      </Row>
      <Row>
        <IconButton size="sm" aria-label={t`Edit`} icon={<LuPencil />} />
        <IconButton size="md" aria-label={t`Edit`} icon={<LuPencil />} />
        <IconButton size="lg" aria-label={t`Edit`} icon={<LuPencil />} />
        <IconButton isRound aria-label={t`Edit`} icon={<LuPencil />} />
        <IconButton isDisabled aria-label={t`Edit`} icon={<LuPencil />} />
        <IconButton isLoading aria-label={t`Loading`} icon={<LuPencil />} />
      </Row>
    </Stack>
  );
}

function ImageZoomViewerDemo() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Trans>Open</Trans>
      </Button>
      <ImageZoomViewer
        open={open}
        src="/carbon-mark-light.svg"
        caption={t`Sales order`}
        alt={t`Sales order`}
        onClose={() => setOpen(false)}
      />
    </Row>
  );
}

function InlineTriggerDemo() {
  const { t } = useLingui();
  return (
    <Row className="gap-6">
      <Cell caption={<Trans>Default</Trans>}>
        <InlineTrigger placeholder={t`Customer`}>{CUSTOMER}</InlineTrigger>
      </Cell>
      <Cell caption={<Trans>Pending</Trans>}>
        <InlineTrigger isEmpty placeholder={t`Customer`} />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>}>
        <InlineTrigger isDisabled>{CUSTOMER}</InlineTrigger>
      </Cell>
    </Row>
  );
}

function InputDemo() {
  const { t } = useLingui();
  return (
    <Stack>
      <Row>
        <Cell caption={<Trans>Default</Trans>} fill>
          <Input defaultValue={CUSTOMER} aria-label={t`Customer`} />
        </Cell>
        <Cell caption={<Trans>Customer</Trans>} fill>
          <Input placeholder={t`Customer`} aria-label={t`Customer`} />
        </Cell>
        <Cell caption={<Trans>Disabled</Trans>} fill>
          <Input isDisabled defaultValue={CUSTOMER} aria-label={t`Customer`} />
        </Cell>
        <Cell caption={<Trans>Read only</Trans>} fill>
          <Input isReadOnly defaultValue={CUSTOMER} aria-label={t`Customer`} />
        </Cell>
        <Cell caption={<Trans>Error</Trans>} fill>
          <FormControl isInvalid>
            <Input defaultValue={CUSTOMER} aria-label={t`Customer`} />
            <FormErrorMessage>
              <Trans>Required</Trans>
            </FormErrorMessage>
          </FormControl>
        </Cell>
      </Row>
      <Row>
        {(["xs", "sm", "md", "lg"] as const).map((size) => (
          <Cell key={size} caption={size} fill>
            <Input size={size} placeholder={t`Customer`} aria-label={size} />
          </Cell>
        ))}
      </Row>
      <Cell caption="MXN" fill>
        <InputGroup>
          <InputLeftAddon>MXN</InputLeftAddon>
          <Input defaultValue="12450.00" aria-label="MXN" />
          <InputRightElement>
            <LuReceipt />
          </InputRightElement>
        </InputGroup>
      </Cell>
    </Stack>
  );
}

function InputOTPDemo() {
  const [value, setValue] = useState("");
  const slots = (
    <>
      <InputOTPGroup>
        <InputOTPSlot index={0} />
        <InputOTPSlot index={1} />
        <InputOTPSlot index={2} />
      </InputOTPGroup>
      <InputOTPSeparator />
      <InputOTPGroup>
        <InputOTPSlot index={3} />
        <InputOTPSlot index={4} />
        <InputOTPSlot index={5} />
      </InputOTPGroup>
    </>
  );
  return (
    <Row className="gap-6">
      <Cell caption={<Trans>Default</Trans>}>
        <InputOTP maxLength={6} value={value} onChange={setValue}>
          {slots}
        </InputOTP>
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>}>
        <InputOTP maxLength={6} value="123456" disabled>
          {slots}
        </InputOTP>
      </Cell>
    </Row>
  );
}

function InspectionPlanPanesDemo() {
  const { t } = useLingui();
  const [tab, setTab] = useState<InspectionPlanTab>("parameters");
  const parameters: InspectionParameter[] = [
    { id: "1", key: t`Item`, value: "M8" },
    { id: "2", key: t`Quantity`, value: "250" }
  ];
  return (
    <Stack className="max-w-md">
      <InspectionPlanTabs
        value={tab}
        onValueChange={setTab}
        characteristicsLabel={<Trans>Quote</Trans>}
      />
      <Frame className="p-0">
        <InspectionPlanParameters parameters={parameters} />
      </Frame>
      <Frame className="p-0">
        <InspectionPlanInstructions
          workInstruction={{
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: t`Sales order` }]
              }
            ]
          }}
        />
      </Frame>
      <Frame className="p-0">
        <InspectionPlanParameters parameters={[]} />
      </Frame>
    </Stack>
  );
}

function KbdDemo() {
  return (
    <Row>
      <Kbd>Ctrl</Kbd>
      <Kbd>K</Kbd>
      <Kbd>Esc</Kbd>
    </Row>
  );
}

function LabelDemo() {
  const { t } = useLingui();
  return (
    <Stack className="max-w-xs">
      <Label htmlFor="design-label-input">
        <Trans>Customer</Trans>
      </Label>
      <Input id="design-label-input" placeholder={t`Customer`} />
    </Stack>
  );
}

function LabelWithHelpDemo() {
  const { t } = useLingui();
  return (
    <Row>
      <LabelWithHelp termId={undefined} text={t`Customer`}>
        <Trans>Customer</Trans>
      </LabelWithHelp>
      <LabelWithHelp termId={undefined} variant="inline">
        <Trans>Supplier</Trans>
      </LabelWithHelp>
    </Row>
  );
}

function LoadingDemo() {
  return (
    <Row className="gap-6">
      <Loading isLoading className="h-16 w-32" />
      <Loading isLoading={false}>
        <Trans>Completed</Trans>
      </Loading>
    </Row>
  );
}

function MenubarDemo() {
  return (
    <Menubar className="max-w-md">
      <MenubarItem>
        <Trans>Quote</Trans>
      </MenubarItem>
      <MenubarItem>
        <Trans>Sales order</Trans>
      </MenubarItem>
      <MenubarItem>
        <Trans>Invoice</Trans>
      </MenubarItem>
    </Menubar>
  );
}

function DialogParts({ onClose }: { onClose: () => void }) {
  return (
    <>
      <Button variant="secondary" onClick={onClose}>
        <Trans>Cancel</Trans>
      </Button>
      <Button onClick={onClose}>
        <Trans>Save</Trans>
      </Button>
    </>
  );
}

function ModalDemo() {
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Trans>Open</Trans>
      </Button>
      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent size="small">
          <ModalHeader>
            <ModalTitle>
              <Trans>Sales order</Trans>
            </ModalTitle>
            <ModalDescription>{ORDER_ID}</ModalDescription>
          </ModalHeader>
          <ModalBody>{CUSTOMER}</ModalBody>
          <ModalFooter>
            <DialogParts onClose={() => setOpen(false)} />
          </ModalFooter>
        </ModalContent>
      </Modal>
    </Row>
  );
}

function ModalCardDemo() {
  const [open, setOpen] = useState(false);
  return (
    <Stack>
      <ModalCardProvider type="card">
        <ModalCard className="max-w-md">
          <ModalCardHeader>
            <ModalCardTitle>
              <Trans>Sales order</Trans>
            </ModalCardTitle>
            <ModalCardDescription>{ORDER_ID}</ModalCardDescription>
          </ModalCardHeader>
          <ModalCardBody>{CUSTOMER}</ModalCardBody>
          <ModalCardFooter>
            <DialogParts onClose={noop} />
          </ModalCardFooter>
        </ModalCard>
      </ModalCardProvider>
      <Row>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          <Trans>Open</Trans>
        </Button>
      </Row>
      <ModalCardProvider type="modal">
        <ModalCard open={open} onClose={() => setOpen(false)}>
          <ModalCardContent size="small">
            <ModalCardHeader>
              <ModalCardTitle>
                <Trans>Sales order</Trans>
              </ModalCardTitle>
              <ModalCardDescription>{ORDER_ID}</ModalCardDescription>
            </ModalCardHeader>
            <ModalCardBody>{CUSTOMER}</ModalCardBody>
            <ModalCardFooter>
              <DialogParts onClose={() => setOpen(false)} />
            </ModalCardFooter>
          </ModalCardContent>
        </ModalCard>
      </ModalCardProvider>
    </Stack>
  );
}

function ModalDrawerDemo() {
  const [drawer, setDrawer] = useState(false);
  const [modal, setModal] = useState(false);
  const parts = (close: () => void) => (
    <ModalDrawerContent>
      <ModalDrawerHeader>
        <ModalDrawerTitle>
          <Trans>Sales order</Trans>
        </ModalDrawerTitle>
        <ModalDrawerDescription>{ORDER_ID}</ModalDrawerDescription>
      </ModalDrawerHeader>
      <ModalDrawerBody>{CUSTOMER}</ModalDrawerBody>
      <ModalDrawerFooter>
        <DialogParts onClose={close} />
      </ModalDrawerFooter>
    </ModalDrawerContent>
  );
  return (
    <Row>
      <Button variant="secondary" onClick={() => setDrawer(true)}>
        <Trans>Open</Trans>
      </Button>
      <ModalDrawerProvider type="drawer">
        <ModalDrawer open={drawer} onOpenChange={setDrawer}>
          {parts(() => setDrawer(false))}
        </ModalDrawer>
      </ModalDrawerProvider>
      <Button variant="secondary" onClick={() => setModal(true)}>
        <Trans>Open</Trans>
      </Button>
      <ModalDrawerProvider type="modal">
        <ModalDrawer open={modal} onOpenChange={setModal}>
          {parts(() => setModal(false))}
        </ModalDrawer>
      </ModalDrawerProvider>
    </Row>
  );
}

function MultiSelectDemo() {
  const { t } = useLingui();
  const [value, setValue] = useState<string[]>(["aceros", "maya"]);
  return (
    <Row>
      <Cell caption={<Trans>Default</Trans>} fill>
        <MultiSelect
          options={CUSTOMERS}
          value={value}
          onChange={setValue}
          placeholder={t`Customer`}
          isClearable
        />
      </Cell>
      <Cell caption={<Trans>Read only</Trans>} fill>
        <MultiSelect
          options={CUSTOMERS}
          value={["aceros"]}
          onChange={noop}
          isReadOnly
          placeholder={t`Customer`}
        />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>} fill>
        <MultiSelect
          options={CUSTOMERS}
          value={[]}
          onChange={noop}
          disabled
          placeholder={t`Customer`}
        />
      </Cell>
    </Row>
  );
}

function PickerListDemo() {
  return (
    <Stack>
      <ComboboxDemo />
      <MultiSelectDemo />
    </Stack>
  );
}

function NavRailDemo() {
  const { t } = useLingui();
  return (
    <div className="relative h-72 min-w-0 overflow-hidden rounded-lg border border-border">
      <SidebarProvider
        keyboardShortcut={false}
        className="min-h-0 h-72"
        defaultOpen
      >
        <NavRail
          forceExpanded
          header={<NavRailSwitcher label={CUSTOMER} sublabel={ORDER_ID} />}
        >
          <NavRailGroup label={t`Sales order`}>
            <NavRailItem icon={<LuHouse />} label={t`Quote`} isActive />
            <NavRailItem icon={<LuShoppingCart />} label={t`Sales order`} />
          </NavRailGroup>
          <NavRailDivider />
          <NavRailItem icon={<LuTruck />} label={t`Supplier`} />
          <NavRailItem icon={<LuReceipt />} label={t`Invoice`} />
        </NavRail>
      </SidebarProvider>
    </div>
  );
}

function NavSheetDemo() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Trans>Open</Trans>
      </Button>
      <NavSheet
        open={open}
        onOpenChange={setOpen}
        header={<div className="px-4 pb-2 text-sm font-medium">{CUSTOMER}</div>}
      >
        <DockMenuSection>
          <button
            type="button"
            aria-current="page"
            className={dockMenuRowClassName}
            onClick={() => setOpen(false)}
          >
            <LuHouse />
            {t`Sales order`}
          </button>
          <button
            type="button"
            className={dockMenuRowClassName}
            onClick={() => setOpen(false)}
          >
            <LuUsers />
            {t`Customer`}
          </button>
        </DockMenuSection>
      </NavSheet>
    </Row>
  );
}

function NonNettableBadgeDemo() {
  return <NonNettableBadge />;
}

function NumberDemo() {
  const { t } = useLingui();
  const field = (props: {
    disabled?: boolean;
    invalid?: boolean;
    value: number;
  }) => (
    <NumberField
      aria-label={t`Total`}
      defaultValue={props.value}
      isDisabled={props.disabled}
      isInvalid={props.invalid}
      formatOptions={INPUT_FORMAT.money("MXN", 2)}
    >
      <NumberInputGroup className="relative">
        <NumberInput isDisabled={props.disabled} isInvalid={props.invalid} />
        {!props.disabled && (
          <NumberInputStepper>
            <NumberIncrementStepper>
              <LuChevronUp />
            </NumberIncrementStepper>
            <NumberDecrementStepper>
              <LuChevronDown />
            </NumberDecrementStepper>
          </NumberInputStepper>
        )}
      </NumberInputGroup>
    </NumberField>
  );
  return (
    <Row>
      <Cell caption={<Trans>Default</Trans>} fill>
        {field({ value: 12450 })}
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>} fill>
        {field({ value: 12450, disabled: true })}
      </Cell>
      <Cell caption={<Trans>Error</Trans>} fill>
        {field({ value: 0, invalid: true })}
      </Cell>
    </Row>
  );
}

function ParagraphDemo() {
  return (
    <Stack className="max-w-md">
      <Paragraph>
        <Trans>Sales order</Trans> {ORDER_ID}
      </Paragraph>
      <Paragraph variant="base/bright">
        <Trans>Customer</Trans> {CUSTOMER}
      </Paragraph>
      <Paragraph variant="small">
        <Trans>Quote</Trans>
      </Paragraph>
      <Paragraph variant="extra-small">
        <Trans>Invoice</Trans>
      </Paragraph>
      <Paragraph variant="extra-small/mono">{ORDER_ID}</Paragraph>
    </Stack>
  );
}

function PopoverDemo() {
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="secondary">
            <Trans>Open</Trans>
          </Button>
        </PopoverTrigger>
        <PopoverContent>
          <PopoverHeader>
            <Trans>Sales order</Trans>
          </PopoverHeader>
          <div className="p-3 text-sm">
            {ORDER_ID} · {CUSTOMER}
          </div>
          <PopoverFooter>
            <PopoverClose asChild>
              <Button size="sm" variant="secondary">
                <Trans>Close</Trans>
              </Button>
            </PopoverClose>
          </PopoverFooter>
        </PopoverContent>
      </Popover>
    </Row>
  );
}

function PopupSheetDemo() {
  return (
    <Stack>
      <p className="text-xs text-muted-foreground">
        <Trans>Sales order</Trans>
      </p>
      <PopoverDemo />
      <HoverCardDemo />
    </Stack>
  );
}

function ProgressDemo() {
  return (
    <Stack className="max-w-md">
      <Progress value={0} />
      <Progress value={35} numerator="35" denominator="100" />
      <Progress value={70} indicatorClassName="bg-warning" />
      <Progress value={100} indicatorClassName="bg-info" />
    </Stack>
  );
}

function PulsingDotDemo() {
  const { t } = useLingui();
  const variants = [
    "green",
    "amber",
    "yellow",
    "orange",
    "red",
    "blue",
    "gray",
    "purple"
  ] as const;
  return (
    <Stack>
      <Row className="gap-4">
        {variants.map((variant) => (
          <PulsingDot key={variant} variant={variant} label={variant} />
        ))}
      </Row>
      <Row className="gap-4">
        {variants.map((variant) => (
          <PulsingDot
            key={variant}
            variant={variant}
            inactive
            label={t`Disabled`}
          />
        ))}
      </Row>
    </Stack>
  );
}

function RadioDemo() {
  const { t } = useLingui();
  const [value, setValue] = useState("quote");
  return (
    <Stack>
      <RadioGroup value={value} onValueChange={setValue}>
        <Cell caption={<Trans>Quote</Trans>}>
          <RadioGroupItem value="quote" aria-label={t`Quote`} />
        </Cell>
        <Cell caption={<Trans>Sales order</Trans>}>
          <RadioGroupItem value="order" aria-label={t`Sales order`} />
        </Cell>
        <Cell caption={<Trans>Disabled</Trans>}>
          <RadioGroupItem value="invoice" disabled aria-label={t`Invoice`} />
        </Cell>
      </RadioGroup>
      <RadioGroup
        value={value}
        onValueChange={setValue}
        className="flex flex-wrap gap-2"
      >
        <RadioGroupButton value="quote">
          <Trans>Quote</Trans>
        </RadioGroupButton>
        <RadioGroupButton value="order">
          <Trans>Sales order</Trans>
        </RadioGroupButton>
      </RadioGroup>
    </Stack>
  );
}

function ResizableDemo() {
  return (
    <ResizablePanelGroup
      direction="horizontal"
      className="h-32 max-w-md rounded-lg border border-border"
    >
      <ResizablePanel defaultSize={50}>
        <div className="p-3 text-sm">
          <Trans>Quote</Trans>
        </div>
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize={50}>
        <div className="p-3 text-sm">
          <Trans>Sales order</Trans>
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function RichTextDemo() {
  const { t } = useLingui();
  const editor = useRichText(`<p>${t`Sales order`} ${ORDER_ID}</p>`);
  return (
    <div className="max-w-xl min-w-0">
      <RichText editor={editor} className="min-h-24" />
    </div>
  );
}

function ScrollAreaDemo() {
  return (
    <ScrollArea className="h-32 max-w-xs rounded-md border border-border">
      <div className="space-y-2 p-3 text-sm">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <div key={n}>
            <Trans>Sales order</Trans> SO-00010{n}
          </div>
        ))}
      </div>
    </ScrollArea>
  );
}

function SelectDemo() {
  const { t } = useLingui();
  const [value, setValue] = useState("quote");
  const items = (
    <SelectContent>
      <SelectGroup>
        <SelectLabel>
          <Trans>Sales order</Trans>
        </SelectLabel>
        <SelectItem value="quote">
          <Trans>Quote</Trans>
        </SelectItem>
        <SelectItem value="order">
          <Trans>Sales order</Trans>
        </SelectItem>
      </SelectGroup>
      <SelectSeparator />
      <SelectItem value="invoice" disabled>
        <Trans>Invoice</Trans>
      </SelectItem>
    </SelectContent>
  );
  return (
    <Row>
      <Cell caption={<Trans>Default</Trans>} fill>
        <Select value={value} onValueChange={setValue}>
          <SelectTrigger aria-label={t`Quote`}>
            <SelectValue placeholder={t`Quote`} />
          </SelectTrigger>
          {items}
        </Select>
      </Cell>
      <Cell caption={<Trans>Pending</Trans>} fill>
        <Select>
          <SelectTrigger size="sm" aria-label={t`Quote`}>
            <SelectValue placeholder={t`Quote`} />
          </SelectTrigger>
          {items}
        </Select>
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>} fill>
        <Select value={value} disabled>
          <SelectTrigger aria-label={t`Quote`}>
            <SelectValue placeholder={t`Quote`} />
          </SelectTrigger>
          {items}
        </Select>
      </Cell>
      <Cell caption={<Trans>Error</Trans>} fill>
        <FormControl isInvalid>
          <Select>
            <SelectTrigger aria-label={t`Quote`}>
              <SelectValue placeholder={t`Quote`} />
            </SelectTrigger>
            {items}
          </Select>
          <FormErrorMessage>
            <Trans>Required</Trans>
          </FormErrorMessage>
        </FormControl>
      </Cell>
    </Row>
  );
}

function SelectSheetDemo() {
  return (
    <Stack>
      <p className="text-xs text-muted-foreground">
        <Trans>Sales order</Trans>
      </p>
      <SelectDemo />
    </Stack>
  );
}

function SeparatorDemo() {
  return (
    <Stack className="max-w-xs">
      <Separator />
      <div className="flex h-6 items-center gap-3 text-sm">
        <Trans>Quote</Trans>
        <Separator orientation="vertical" />
        <Trans>Invoice</Trans>
      </div>
    </Stack>
  );
}

function ShortcutHelpOverlayDemo() {
  const { t } = useLingui();
  return (
    <Stack>
      <p className="text-sm text-muted-foreground">
        <Trans>Preview not available outside its screen</Trans>
      </p>
      <Row>
        <ShortcutHelpKeys shortcut={SHORTCUTS.help} />
        <ShortcutHelpKeys shortcut={SHORTCUTS.confirm} />
        <ShortcutHelpKeys shortcut={["g", "s"]} />
      </Row>
      <span className="sr-only">{t`Save`}</span>
    </Stack>
  );
}

function ShortcutKeyDemo() {
  return (
    <Row className="gap-4">
      <ShortcutKey shortcut={SHORTCUTS.confirm} variant="small" />
      <ShortcutKey shortcut={SHORTCUTS.newRecord} variant="medium" />
      <ShortcutKey shortcut={SHORTCUTS.sidebarToggle} variant="help" />
    </Row>
  );
}

function SidebarDemo() {
  return (
    <div className="h-72 min-w-0 max-w-xs overflow-hidden rounded-lg border border-border">
      <SidebarProvider keyboardShortcut={false} className="min-h-0 h-72">
        <Sidebar collapsible="none">
          <SidebarHeader>{CUSTOMER}</SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>
                <Trans>Sales order</Trans>
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive>
                      <LuFileText />
                      <Trans>Quote</Trans>
                    </SidebarMenuButton>
                    <SidebarMenuBadge>3</SidebarMenuBadge>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton>
                      <LuShoppingCart />
                      <Trans>Sales order</Trans>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>{ORDER_ID}</SidebarFooter>
        </Sidebar>
      </SidebarProvider>
    </div>
  );
}

function SignaturePadDemo() {
  const ref = useRef<SignaturePadHandle>(null);
  const [empty, setEmpty] = useState(true);
  return (
    <Stack className="max-w-sm">
      <Frame className="h-32 p-0">
        <SignaturePad ref={ref} className="h-full w-full" onChange={setEmpty} />
      </Frame>
      <Row>
        <Button
          variant="secondary"
          isDisabled={empty}
          onClick={() => ref.current?.clear()}
        >
          <Trans>Cancel</Trans>
        </Button>
      </Row>
    </Stack>
  );
}

function SkeletonDemo() {
  return (
    <Stack className="max-w-xs">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="size-10 rounded-full" />
      <Skeleton className="h-20 w-full" />
    </Stack>
  );
}

function SliderDemo() {
  const { t } = useLingui();
  const [value, setValue] = useState([40]);
  return (
    <Stack className="max-w-xs">
      <Slider value={value} onValueChange={setValue} aria-label={t`Total`} />
      <Slider defaultValue={[60]} disabled aria-label={t`Disabled`} />
    </Stack>
  );
}

function SpinnerDemo() {
  return (
    <Row className="gap-4">
      <Spinner size={12} />
      <Spinner size={16} />
      <Spinner size={24} />
      <Spinner size={32} />
    </Row>
  );
}

function SplitButtonDemo() {
  const items = (label: ReactNode) => [
    { label, onClick: noop, icon: <LuCopy /> },
    { label: <Trans>Cancel</Trans>, onClick: noop, disabled: true }
  ];
  return (
    <Stack>
      <Row>
        {(["primary", "secondary", "ghost", "destructive"] as const).map(
          (variant) => (
            <SplitButton
              key={variant}
              variant={variant}
              dropdownItems={items(<Trans>Duplicate</Trans>)}
              onClick={noop}
            >
              <Trans>Save</Trans>
            </SplitButton>
          )
        )}
      </Row>
      <Row>
        <SplitButton size="sm" dropdownItems={items(<Trans>Duplicate</Trans>)}>
          <Trans>Save</Trans>
        </SplitButton>
        <SplitButton isDisabled dropdownItems={items(<Trans>Duplicate</Trans>)}>
          <Trans>Disabled</Trans>
        </SplitButton>
        <SplitButton isLoading dropdownItems={items(<Trans>Duplicate</Trans>)}>
          <Trans>Loading</Trans>
        </SplitButton>
      </Row>
    </Stack>
  );
}

function StatusDemo() {
  const { t } = useLingui();
  const colors = [
    ["green", t`Completed`],
    ["orange", t`Overdue`],
    ["red", t`Rejected`],
    ["yellow", t`Pending`],
    ["blue", t`In progress`],
    ["purple", t`Active`],
    ["gray", t`Disabled`]
  ] as const;
  return (
    <Stack>
      <Row>
        {colors.map(([color, label]) => (
          <Status key={color} color={color}>
            {label}
          </Status>
        ))}
      </Row>
      <Row>
        {colors.map(([color, label]) => (
          <Status key={color} color={color} iconOnly>
            {label}
          </Status>
        ))}
      </Row>
    </Stack>
  );
}

function SubheadingDemo() {
  return (
    <Stack className="gap-1">
      <Subheading>
        <Trans>Sales order</Trans>
      </Subheading>
      <Subheading variant="light">
        <Trans>Customer</Trans>
      </Subheading>
    </Stack>
  );
}

function SwitchDemo() {
  const { t } = useLingui();
  const [on, setOn] = useState(true);
  return (
    <Row className="gap-6">
      <Switch label={t`Active`} checked={on} onCheckedChange={setOn} />
      <Switch label={t`Default`} />
      <Switch variant="small" label={t`Active`} defaultChecked />
      <Switch label={t`Disabled`} disabled />
      <Switch label={t`Disabled`} disabled defaultChecked />
    </Row>
  );
}

function TabBarDemo() {
  const { t } = useLingui();
  const [tab, setTab] = useState("order");
  return (
    <TabBar className="max-w-sm rounded-lg border border-border md:flex">
      <TabBarItem
        icon={<LuHouse />}
        label={t`Quote`}
        isActive={tab === "quote"}
        onClick={() => setTab("quote")}
      />
      <TabBarItem
        icon={<LuShoppingCart />}
        label={t`Sales order`}
        isActive={tab === "order"}
        pill
        count={3}
        onClick={() => setTab("order")}
      />
      <TabBarItem
        icon={<LuReceipt />}
        label={t`Invoice`}
        isActive={tab === "invoice"}
        onClick={() => setTab("invoice")}
      />
    </TabBar>
  );
}

function TableDemo() {
  const { t } = useLingui();
  const rows = [
    { id: "SO-000101", customer: CUSTOMER, total: 12450, status: "green" },
    {
      id: "SO-000102",
      customer: "Grupo Industrial Maya",
      total: 8300,
      status: "yellow"
    },
    {
      id: "SO-000103",
      customer: "Manufacturas del Bajío",
      total: 980,
      status: "red"
    }
  ] as const;
  const labels = {
    green: t`Completed`,
    yellow: t`Pending`,
    red: t`Rejected`
  };
  return (
    <div className="min-w-0 overflow-x-auto">
      <Table>
        <Thead>
          <Tr>
            <Th>
              <Trans>Sales order</Trans>
            </Th>
            <Th>
              <Trans>Customer</Trans>
            </Th>
            <Th>
              <Trans>Total</Trans>
            </Th>
            <Th>
              <Trans>Default</Trans>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {rows.map((row) => (
            <Tr key={row.id}>
              <Td>{row.id}</Td>
              <Td>{row.customer}</Td>
              <Td className="tabular-nums">{mxn.format(row.total)}</Td>
              <Td>
                <Status color={row.status}>{labels[row.status]}</Status>
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </div>
  );
}

function TabsDemo() {
  return (
    <Tabs defaultValue="quote" className="max-w-md">
      <TabsList>
        <TabsTrigger value="quote">
          <Trans>Quote</Trans>
        </TabsTrigger>
        <TabsTrigger value="order">
          <Trans>Sales order</Trans>
        </TabsTrigger>
        <TabsTrigger value="invoice" disabled>
          <Trans>Invoice</Trans>
        </TabsTrigger>
      </TabsList>
      <TabsContent value="quote" className="pt-3 text-sm">
        {CUSTOMER}
      </TabsContent>
      <TabsContent value="order" className="pt-3 text-sm">
        {ORDER_ID}
      </TabsContent>
    </Tabs>
  );
}

function TextareaDemo() {
  const { t } = useLingui();
  return (
    <Row className="items-start">
      <Cell caption={<Trans>Default</Trans>} fill>
        <Textarea placeholder={t`Customer`} aria-label={t`Customer`} />
      </Cell>
      <Cell caption={<Trans>Disabled</Trans>} fill>
        <Textarea disabled defaultValue={CUSTOMER} aria-label={t`Customer`} />
      </Cell>
      <Cell caption={<Trans>Read only</Trans>} fill>
        <Textarea readOnly defaultValue={CUSTOMER} aria-label={t`Customer`} />
      </Cell>
      <Cell caption={<Trans>Error</Trans>} fill>
        <FormControl isInvalid>
          <Textarea aria-label={t`Customer`} />
          <FormErrorMessage>
            <Trans>Required</Trans>
          </FormErrorMessage>
        </FormControl>
      </Cell>
    </Row>
  );
}

function TextShimmerDemo() {
  const { t } = useLingui();
  return <TextShimmer>{t`Loading`}</TextShimmer>;
}

function ToastDemo() {
  const { t } = useLingui();
  return (
    <Row>
      <Button
        variant="secondary"
        onClick={() => toast.success(t`Sales order saved`)}
      >
        <Trans>Save</Trans>
      </Button>
      <Button
        variant="destructive"
        onClick={() => toast.error(t`Sales order not saved`)}
      >
        <Trans>Error</Trans>
      </Button>
    </Row>
  );
}

function ToggleDemo() {
  const { t } = useLingui();
  const [on, setOn] = useState(true);
  return (
    <Row>
      <Toggle pressed={on} onPressedChange={setOn} aria-label={t`Active`}>
        <LuStar />
      </Toggle>
      <Toggle variant="outline" aria-label={t`Default`}>
        <LuStar />
      </Toggle>
      <Toggle size="sm" aria-label={t`Default`}>
        <LuStar />
      </Toggle>
      <Toggle disabled aria-label={t`Disabled`}>
        <LuStar />
      </Toggle>
    </Row>
  );
}

function ToggleGroupDemo() {
  const [value, setValue] = useState("quote");
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={value}
      onValueChange={(v) => v && setValue(v)}
      className="justify-start"
    >
      <ToggleGroupItem value="quote">
        <Trans>Quote</Trans>
      </ToggleGroupItem>
      <ToggleGroupItem value="order">
        <Trans>Sales order</Trans>
      </ToggleGroupItem>
      <ToggleGroupItem value="invoice" disabled>
        <Trans>Invoice</Trans>
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

function TooltipDemo() {
  return (
    <Row>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="secondary">
            <Trans>Sales order</Trans>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {ORDER_ID} · {CUSTOMER}
        </TooltipContent>
      </Tooltip>
    </Row>
  );
}

function TrackedEntityPickerDemo() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Row>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Trans>Open</Trans>
      </Button>
      <TrackedEntityPicker
        open={open}
        trackingType="Batch"
        title={t`Sales order`}
        quantityRequired={10}
        entities={[
          {
            trackedEntityId: "te1",
            readableId: "LOTE-0001",
            storageUnitName: "A-01",
            availableQuantity: 40,
            expirationDate: "2027-06-30",
            createdAt: "2026-01-10"
          },
          {
            trackedEntityId: "te2",
            readableId: "LOTE-0002",
            storageUnitName: "A-02",
            availableQuantity: 12,
            createdAt: "2026-02-15"
          }
        ]}
        onSelect={() => setOpen(false)}
        onClose={() => setOpen(false)}
      />
    </Row>
  );
}

function TruncatedTooltipTextDemo() {
  return (
    <div className="w-40 min-w-0">
      <TruncatedTooltipText
        tooltip={`${CUSTOMER} · ${ORDER_ID}`}
        className="block truncate"
      >
        {`${CUSTOMER} · ${ORDER_ID}`}
      </TruncatedTooltipText>
    </div>
  );
}

function TVColorBarsDemo() {
  // The bars fill their positioned parent (absolute inset-0).
  return (
    <div className="relative h-24 w-full max-w-sm overflow-hidden rounded-lg">
      <TVColorBars />
    </div>
  );
}

function VariableTextDemo() {
  const { t } = useLingui();
  const [parts, setParts] = useState<VariableTextPart[]>([
    { kind: "text", text: `${t`Sales order`} ` },
    { kind: "token", id: "customer", label: t`Customer` }
  ]);
  return (
    <div className="min-w-0 max-w-md">
      <VariableText
        value={parts}
        onChange={setParts}
        placeholder={t`Sales order`}
        suggestionChar="{"
        suggestionItems={() => [
          { id: "customer", label: t`Customer` },
          { id: "supplier", label: t`Supplier` }
        ]}
      />
    </div>
  );
}

const WEEK = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06"
];

function WeekHoursDemo() {
  const { t } = useLingui();
  const [hours, setHours] = useState<Record<string, number>>({
    "a:2026-11-30": 4,
    "a:2026-12-01": 8,
    "b:2026-12-01": 2
  });
  const [selected, setSelected] = useState<string | null>("a");
  const rowDefs = [
    { key: "a", label: "OT-102", title: t`Sales order` },
    { key: "b", label: "OT-103", title: t`Quote` }
  ];
  const tones = weekHoursTones(rowDefs);
  const rows: WeekHoursRow[] = rowDefs.map((r) => ({
    ...r,
    tone: tones.get(r.key)!
  }));
  return (
    <div className="min-w-0 overflow-x-auto">
      <WeekHoursChart
        days={WEEK}
        today="2026-12-02"
        rows={rows}
        selectedKey={selected}
        hoursOf={(row, day) => hours[`${row}:${day}`] ?? 0}
        enteredAt={() => null}
        isEditable={() => true}
        formatHours={(h) => `${h}`}
        onSelect={setSelected}
        onCommit={(row, day, h) =>
          setHours((prev) => ({ ...prev, [`${row}:${day}`]: h }))
        }
      />
    </div>
  );
}

export const designDemos: Record<DemoFile, () => ReactNode> = {
  "Accordion.tsx": () => <AccordionDemo />,
  "Acknowledge.tsx": () => <AcknowledgeDemo />,
  "ActionBar.tsx": () => <Unavailable />,
  "ActionMenu.tsx": () => <ActionMenuDemo />,
  "ActionPresentation.tsx": () => <Unavailable />,
  "Alert.tsx": () => <AlertDemo />,
  "AnnouncementBar.tsx": () => <AnnouncementBarDemo />,
  "Avatar.tsx": () => <AvatarDemo />,
  "Badge.tsx": () => <BadgeDemo />,
  "BarProgress.tsx": () => <BarProgressDemo />,
  "BottomSheet.tsx": () => <BottomSheetDemo />,
  "Brackets.tsx": () => <Unavailable />,
  "Button.tsx": () => <ButtonDemo />,
  "CarbonPulse.tsx": () => <CarbonPulseDemo />,
  "Card.tsx": () => <CardDemo />,
  "Carousel.tsx": () => <CarouselDemo />,
  "Chart.tsx": () => <ChartDemo />,
  "Checkbox.tsx": () => <CheckboxDemo />,
  "ChoiceCard.tsx": () => <ChoiceCardDemo />,
  "ChoiceSelect.tsx": () => <ChoiceSelectDemo />,
  "CodeBlock.tsx": () => <CodeBlockDemo />,
  "CodeBlockHighlighted.tsx": () => <CodeBlockDemo />,
  "Collapsible.tsx": () => <CollapsibleDemo />,
  "ColorPicker.tsx": () => <ColorPickerDemo />,
  "Combobox.tsx": () => <ComboboxDemo />,
  "Command.tsx": () => <CommandDemo />,
  "Copy.tsx": () => <CopyDemo />,
  "Count.tsx": () => <CountDemo />,
  "CreateableCombobox.tsx": () => <CreatableComboboxDemo />,
  "CreateableMultiSelect.tsx": () => <CreatableMultiSelectDemo />,
  // The pickers read the browser's time zone and locale: rendered on the
  // server they mismatch and the whole page falls back to client rendering.
  Date: () => (
    <ClientOnly fallback={<Skeleton className="h-96 w-full" />}>
      {() => <DateDemo />}
    </ClientOnly>
  ),
  "DateTime.tsx": () => <DateTimeDemo />,
  "DisabledReason.tsx": () => <DisabledReasonDemo />,
  "Dock.tsx": () => <DockDemo />,
  "Drawer.tsx": () => <DrawerDemo />,
  "Dropdown.tsx": () => <DropdownDemo />,
  Editor: () => <EditorDemo />,
  "Enumerable.tsx": () => <EnumerableDemo />,
  ErrorBoundary: () => <ErrorBoundaryDemo />,
  "ErrorReason.tsx": () => <ErrorReasonDemo />,
  "File.tsx": () => <FileDemo />,
  Form: () => <FormDemo />,
  "FunnelChart.tsx": () => <FunnelChartDemo />,
  "GeneratedAvatar.tsx": () => <GeneratedAvatarDemo />,
  "Heading.tsx": () => <HeadingDemo />,
  "HoverCard.tsx": () => <HoverCardDemo />,
  "HStack.tsx": () => <HStackDemo />,
  "HTML.tsx": () => <HTMLDemo />,
  "IconButton.tsx": () => <IconButtonDemo />,
  "ImageZoomViewer.tsx": () => <ImageZoomViewerDemo />,
  "InlineTrigger.tsx": () => <InlineTriggerDemo />,
  "Input.tsx": () => <InputDemo />,
  "InputOTP.tsx": () => <InputOTPDemo />,
  "InspectionPlanPanes.tsx": () => <InspectionPlanPanesDemo />,
  "Kbd.tsx": () => <KbdDemo />,
  "Label.tsx": () => <LabelDemo />,
  "LabelWithHelp.tsx": () => <LabelWithHelpDemo />,
  "Loading.tsx": () => <LoadingDemo />,
  "Menu.tsx": () => <MenuDemo />,
  "Menubar.tsx": () => <MenubarDemo />,
  "MenuSheet.tsx": () => <MenuSheetDemo />,
  "Modal.tsx": () => <ModalDemo />,
  "ModalCard.tsx": () => <ModalCardDemo />,
  "ModalDrawer.tsx": () => <ModalDrawerDemo />,
  "MultiSelect.tsx": () => <MultiSelectDemo />,
  "NavRail.tsx": () => <NavRailDemo />,
  "NavSheet.tsx": () => <NavSheetDemo />,
  "NonNettableBadge.tsx": () => <NonNettableBadgeDemo />,
  "Number.tsx": () => <NumberDemo />,
  "Paragraph.tsx": () => <ParagraphDemo />,
  "PickerList.tsx": () => <PickerListDemo />,
  "Popover.tsx": () => <PopoverDemo />,
  "PopupSheet.tsx": () => <PopupSheetDemo />,
  "Progress.tsx": () => <ProgressDemo />,
  "PulsingDot.tsx": () => <PulsingDotDemo />,
  "Radio.tsx": () => <RadioDemo />,
  "Resizable.tsx": () => <ResizableDemo />,
  RichText: () => <RichTextDemo />,
  "ScrollArea.tsx": () => <ScrollAreaDemo />,
  "Select.tsx": () => <SelectDemo />,
  "SelectSheet.tsx": () => <SelectSheetDemo />,
  "Separator.tsx": () => <SeparatorDemo />,
  "ShortcutHelpOverlay.tsx": () => <ShortcutHelpOverlayDemo />,
  "ShortcutKey.tsx": () => <ShortcutKeyDemo />,
  "Sidebar.tsx": () => <SidebarDemo />,
  "SignaturePad.tsx": () => <SignaturePadDemo />,
  "Skeleton.tsx": () => <SkeletonDemo />,
  "Slider.tsx": () => <SliderDemo />,
  "Spinner.tsx": () => <SpinnerDemo />,
  "SplitButton.tsx": () => <SplitButtonDemo />,
  "Status.tsx": () => <StatusDemo />,
  "Subheading.tsx": () => <SubheadingDemo />,
  "Switch.tsx": () => <SwitchDemo />,
  "TabBar.tsx": () => <TabBarDemo />,
  "Table.tsx": () => <TableDemo />,
  "Tabs.tsx": () => <TabsDemo />,
  "Textarea.tsx": () => <TextareaDemo />,
  "TextShimmer.tsx": () => <TextShimmerDemo />,
  "Toast.tsx": () => <ToastDemo />,
  "Toggle.tsx": () => <ToggleDemo />,
  "ToggleGroup.tsx": () => <ToggleGroupDemo />,
  "Tooltip.tsx": () => <TooltipDemo />,
  "TrackedEntityPicker.tsx": () => <TrackedEntityPickerDemo />,
  "TruncatedTooltipText.tsx": () => <TruncatedTooltipTextDemo />,
  "TVColorBars.tsx": () => <TVColorBarsDemo />,
  VariableText: () => <VariableTextDemo />,
  "VStack.tsx": () => <VStackDemo />,
  WeekHours: () => <WeekHoursDemo />
};
