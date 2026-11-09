alter table orders add column status text not null default 'pending';
create index orders_status_idx on orders (status);
