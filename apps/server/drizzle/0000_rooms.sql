CREATE TABLE "rooms" (
	"code" text PRIMARY KEY NOT NULL,
	"state" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seats" (
	"token" text PRIMARY KEY NOT NULL,
	"room" text NOT NULL,
	"seat" integer NOT NULL,
	"device" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "seats" ADD CONSTRAINT "seats_room_rooms_code_fk" FOREIGN KEY ("room") REFERENCES "public"."rooms"("code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rooms_updated_at_idx" ON "rooms" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "seats_room_idx" ON "seats" USING btree ("room");