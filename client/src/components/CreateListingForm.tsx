import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { insertListingBaseSchema, refineListingServices } from "@shared/schema";
import { z } from "zod";
import { useCreateListing } from "@/hooks/use-listings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { format, startOfDay, endOfDay } from "date-fns";
import { CalendarIcon, Loader2, X, ImageIcon, Car, Bike } from "lucide-react";
import { useLocation } from "wouter";
import { useState, useRef } from "react";
import { useToast } from "@/hooks/use-toast";

// Prices are typed in dollars here and converted to cents on submit.
const formSchema = insertListingBaseSchema
  .extend({
    price: z.coerce.number().min(0),
    transportSeats: z.coerce.number().int().min(1, "Seats must be at least 1").max(20, "Seats can't be more than 20").nullish(),
    transportPrice: z.coerce.number().min(0.01, "Ride price must be at least $0.01").nullish(),
  })
  .superRefine((data, ctx) => {
    if (data.offersParking && data.price < 0.01) {
      ctx.addIssue({ code: "custom", path: ["price"], message: "Price must be at least $0.01" });
    }
    refineListingServices(data, ctx);
  });

type FormValues = z.infer<typeof formSchema>;

// Also enforced by the server and by S3 itself.
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function CreateListingForm() {
  const [, setLocation] = useLocation();
  const { mutate, isPending } = useCreateListing();
  const [uploading, setUploading] = useState(false);
  const [transportAck, setTransportAck] = useState(false);
  const [showAckError, setShowAckError] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: "",
      description: "",
      address: "",
      imageUrl: "",
      price: 0,
      spaces: 1,
      offersParking: true,
      offersTransport: false,
      transportSeats: undefined,
      transportPrice: undefined,
      availableFrom: new Date(),
      availableTo: new Date(Date.now() + 86400000),
    },
  });

  const offersParking = form.watch("offersParking");
  const offersTransport = form.watch("offersTransport");

  const handleImageUpload = async (file: File) => {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      toast({ title: "Upload Failed", description: "Only JPEG, PNG, WebP, and GIF images are allowed", variant: "destructive" });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast({ title: "Upload Failed", description: "Image must be under 5MB", variant: "destructive" });
      return;
    }

    setUploading(true);
    try {
      // 1. Ask the server for a one-time upload URL.
      const presignRes = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: file.type, size: file.size }),
        credentials: "include",
      });

      if (!presignRes.ok) {
        const json = await presignRes.json().catch(() => ({}));
        throw new Error(json.message || "Failed to upload image");
      }

      const { url, headers, imageUrl } = await presignRes.json();

      // 2. Upload the file straight to S3.
      const uploadRes = await fetch(url, { method: "PUT", headers, body: file });
      if (!uploadRes.ok) {
        // S3 answers with XML like <Code>AccessDenied</Code>; show the code
        // so a failed upload says why.
        const body = await uploadRes.text().catch(() => "");
        const code = body.match(/<Code>([^<]+)<\/Code>/)?.[1];
        const detail = body.match(/<Message>([^<]+)<\/Message>/)?.[1];
        throw new Error(
          code
            ? `Failed to upload image (${code}${detail ? `: ${detail}` : ""})`
            : `Failed to upload image (HTTP ${uploadRes.status})`,
        );
      }

      form.setValue("imageUrl", imageUrl);
      setPreviewUrl(imageUrl);
    } catch (error: any) {
      toast({ title: "Upload Failed", description: error.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const removeImage = () => {
    form.setValue("imageUrl", "");
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const onSubmit = (data: FormValues) => {
    if (endOfDay(data.availableTo) < startOfDay(data.availableFrom)) {
      toast({ title: "Invalid dates", description: "'Available To' must be on or after 'Available From'", variant: "destructive" });
      return;
    }
    if (data.offersTransport && !transportAck) {
      setShowAckError(true);
      return;
    }
    const transportPriceCents = data.offersTransport && data.transportPrice
      ? Math.round(data.transportPrice * 100)
      : null;
    const apiData = {
      ...data,
      availableFrom: startOfDay(data.availableFrom),
      availableTo: endOfDay(data.availableTo),
      // A transport-only listing has no parking price; the ride price stands in.
      price: data.offersParking ? Math.round(data.price * 100) : (transportPriceCents ?? 0),
      transportSeats: data.offersTransport ? data.transportSeats : null,
      transportPrice: transportPriceCents,
    };
    
    mutate(apiData, {
      onSuccess: () => {
        setLocation("/my-listings");
      },
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <div className="space-y-3">
          <FormLabel>What do you offer?</FormLabel>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="offersParking"
              render={({ field }) => (
                <label className="flex items-start gap-3 rounded-lg border p-4 cursor-pointer hover:bg-muted/30">
                  <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} data-testid="checkbox-offers-parking" />
                  <div>
                    <div className="flex items-center gap-2 font-medium"><Car className="h-4 w-4" /> Parking</div>
                    <p className="text-xs text-muted-foreground">Rent your driveway or lot.</p>
                  </div>
                </label>
              )}
            />
            <FormField
              control={form.control}
              name="offersTransport"
              render={({ field }) => (
                <label className="flex items-start gap-3 rounded-lg border p-4 cursor-pointer hover:bg-muted/30">
                  <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} data-testid="checkbox-offers-transport" />
                  <div>
                    <div className="flex items-center gap-2 font-medium"><Bike className="h-4 w-4" /> Transport</div>
                    <p className="text-xs text-muted-foreground">Pedicab rides to the stadium.</p>
                  </div>
                </label>
              )}
            />
          </div>
          <p className="text-xs text-muted-foreground">Offer one or both.</p>
          <FormMessage>{form.formState.errors.offersParking?.message}</FormMessage>
        </div>

        {offersTransport && (
          <div className="grid gap-6 md:grid-cols-2 rounded-lg border bg-muted/20 p-4">
            <FormField
              control={form.control}
              name="transportSeats"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Seats per ride</FormLabel>
                  <FormControl>
                    <Input type="number" min={1} max={20} placeholder="4" {...field} value={field.value ?? ""} data-testid="input-transport-seats" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="transportPrice"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Price per ride ($)</FormLabel>
                  <FormControl>
                    <Input type="number" step="0.01" placeholder="10.00" {...field} value={field.value ?? ""} data-testid="input-transport-price" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="md:col-span-2">
              <label className="flex items-start gap-3 text-sm cursor-pointer" data-testid="label-transport-ack">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4"
                  checked={transportAck}
                  onChange={(e) => {
                    setTransportAck(e.target.checked);
                    if (e.target.checked) setShowAckError(false);
                  }}
                  data-testid="checkbox-transport-ack"
                />
                <span>
                  I understand that I provide this pedicab service myself, not ParkNeighbor. I am responsible for any
                  permits, licenses, insurance and local rules that apply to it, and for the safety of my passengers.
                </span>
              </label>
              {showAckError && !transportAck && (
                <p className="text-sm font-medium text-destructive mt-2" data-testid="text-transport-ack-error">
                  Please confirm this to offer pedicab rides.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Listing Title</FormLabel>
                <FormControl>
                  <Input placeholder="e.g. 5 min walk to Hard Rock" {...field} data-testid="input-listing-title" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {offersParking && (
            <FormField
              control={form.control}
              name="price"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Parking price ($)</FormLabel>
                  <FormControl>
                    <Input type="number" step="0.01" placeholder="25.00" {...field} data-testid="input-listing-price" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          {offersParking && (
            <FormField
              control={form.control}
              name="spaces"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Spaces available</FormLabel>
                  <FormControl>
                    <Input type="number" min={1} max={50} placeholder="1" {...field} data-testid="input-listing-spaces" />
                  </FormControl>
                  <FormDescription>How many cars fit. Each driver books one space.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
        </div>

        <FormField
          control={form.control}
          name="address"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Address</FormLabel>
              <FormControl>
                <Input placeholder="123 Stadium Dr, Miami Gardens, FL" {...field} data-testid="input-listing-address" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Description</FormLabel>
              <FormControl>
                <Textarea 
                  placeholder="Describe your spot (paved, grass, secure, etc.)" 
                  className="min-h-[100px]"
                  {...field} 
                  data-testid="input-listing-description"
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="imageUrl"
          render={() => (
            <FormItem>
              <FormLabel>Photo of Your Spot</FormLabel>
              <FormControl>
                <div>
                  {previewUrl ? (
                    <div className="relative rounded-lg overflow-hidden border">
                      <img src={previewUrl} alt="Parking spot preview" className="w-full h-48 object-cover" />
                      <Button
                        type="button"
                        variant="destructive"
                        size="icon"
                        className="absolute top-2 right-2 h-8 w-8 rounded-full"
                        onClick={removeImage}
                        data-testid="button-remove-image"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <div
                      className="border-2 border-dashed rounded-lg p-8 text-center cursor-pointer hover:border-primary/50 hover:bg-muted/30 transition-colors"
                      onClick={() => fileInputRef.current?.click()}
                      data-testid="button-upload-image"
                    >
                      {uploading ? (
                        <div className="flex flex-col items-center gap-2">
                          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                          <p className="text-sm text-muted-foreground">Uploading...</p>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-2">
                          <ImageIcon className="h-8 w-8 text-muted-foreground" />
                          <p className="text-sm font-medium">Click to upload a photo</p>
                          <p className="text-xs text-muted-foreground">JPEG, PNG, WebP or GIF (max 5MB)</p>
                        </div>
                      )}
                    </div>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImageUpload(file);
                    }}
                  />
                </div>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid gap-6 md:grid-cols-2">
          <FormField
            control={form.control}
            name="availableFrom"
            render={({ field }) => (
              <FormItem className="flex flex-col">
                <FormLabel>Available From</FormLabel>
                <Popover>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button
                        variant={"outline"}
                        className={cn(
                          "w-full pl-3 text-left font-normal",
                          !field.value && "text-muted-foreground"
                        )}
                      >
                        {field.value ? (
                          format(field.value, "PPP")
                        ) : (
                          <span>Pick a date</span>
                        )}
                        <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                      </Button>
                    </FormControl>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={field.value}
                      onSelect={field.onChange}
                      disabled={(date) => date < new Date()}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="availableTo"
            render={({ field }) => (
              <FormItem className="flex flex-col">
                <FormLabel>Available To</FormLabel>
                <Popover>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button
                        variant={"outline"}
                        className={cn(
                          "w-full pl-3 text-left font-normal",
                          !field.value && "text-muted-foreground"
                        )}
                      >
                        {field.value ? (
                          format(field.value, "PPP")
                        ) : (
                          <span>Pick a date</span>
                        )}
                        <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                      </Button>
                    </FormControl>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={field.value}
                      onSelect={field.onChange}
                      disabled={(date) => date < new Date()}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <Button 
          type="submit" 
          disabled={isPending || uploading}
          className="w-full bg-gradient-to-r from-primary to-primary/90 shadow-lg shadow-primary/25 hover:shadow-xl hover:shadow-primary/30"
          data-testid="button-create-listing"
        >
          {isPending ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Creating Listing...
            </>
          ) : (
            "Create Listing"
          )}
        </Button>
      </form>
    </Form>
  );
}
