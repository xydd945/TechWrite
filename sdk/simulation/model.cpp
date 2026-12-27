// SPDX-License-Identifier: MIT
// Runtime for a trusted Verilated model. The separate session adapter owns
// JSON, lifecycle and flow control. Only 0/1 values enter a two-state model.
#include "Vdw.h"
#include "verilated.h"
#include "verilated_syms.h"
#include "verilated_vpi.h"
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#define DW_DUP _dup
#define DW_DUP2 _dup2
#define DW_OPEN _fdopen
#else
#include <unistd.h>
#define DW_DUP dup
#define DW_DUP2 dup2
#define DW_OPEN fdopen
#endif

namespace {
struct Signal {
    std::string name;
    vpiHandle handle;
    unsigned bits;
    bool write, force, sign, array;
    int lo, hi;
};
std::string encode(const std::string& name) {
    std::string out;
    static constexpr char digits[] = "0123456789abcdef";
    for (unsigned char c : name) {
        out += digits[c >> 4];
        out += digits[c & 15];
    }
    return out;
}
void check(bool ok,const char* error) {
    if (!ok) throw std::runtime_error(error);
}
std::string get(const Signal& pin) {
    s_vpi_value value{};
    value.format = vpiBinStrVal;
    vpi_get_value(pin.handle,&value);
    check(value.value.str,"VPI read failed");
    return value.value.str;
}
void put(const Signal& pin,std::string data,int flag) {
    check(!pin.array && (flag==vpiNoDelay ? pin.write : pin.force),"signal does not support this operation");
    if(flag==vpiReleaseFlag)data.assign(pin.bits,'0');
    check(data.size()==pin.bits && data.find_first_not_of("01")==std::string::npos,"invalid two-state word");
    s_vpi_value v{};
    v.format=vpiBinStrVal;
    v.value.str=data.data();
    check(vpi_put_value(pin.handle,&v,nullptr,flag)!=nullptr,"VPI rejected assignment");
}
std::string describe(size_t id,const Signal& pin) {
    std::ostringstream s;
    s<<"P "<<id<<' '<<pin.bits<<' '<<pin.write<<' '<<pin.force<<' '<<pin.sign<<' '
     <<pin.array<<' '<<pin.lo<<' '<<pin.hi<<' '<<encode(pin.name)<<'\n';
    return s.str();
}
struct Machine {
    VerilatedContext context;
    std::unique_ptr<Vdw> top;
    std::vector<Signal> pins;
    std::vector<size_t> watched;
    std::map<size_t,std::string> prior;
    std::map<size_t,std::string> stops;
    std::map<size_t,bool> active;
    int clock=-1;
    uint64_t half=1,next=1;
    Machine(int argc,char** argv) {
        context.threads(1);
        context.commandArgs(argc,argv);
        top=std::make_unique<Vdw>(&context);
        eval();
        for(const auto& [scopeName,scope] : *context.scopeNameMap()) {
            if(!scope->varsp())continue;
            for(const auto& [key,var] : *scope->varsp()) {
                std::string full=std::string(scopeName)+"."+key;
                if(full.find("__V")!=std::string::npos || var.udims()>1 ||
                   var.vltype()<VLVT_UINT8 || var.vltype()>VLVT_WDATA || !var.entBits())continue;
                auto h=vpi_handle_by_name(full.data(),nullptr);
                if(!h)continue;
                const bool memory=var.udims()==1;
                int lo=0,hi=0;
                if(memory) {
                    const auto& bound=var.unpackedRanges().front();
                    lo=std::min(bound.left(),bound.right()); hi=std::max(bound.left(),bound.right());
                }
                pins.push_back({full,h,var.entBits(),var.isPublicRW()&&!var.isContinuously(),
                    var.isForceable()&&!memory,var.isSigned(),memory,lo,hi});
            }
        }
    }
    ~Machine() {
        top->final();
        for(auto& pin:pins) vpi_free_object(pin.handle);
    }
    void eval() {
        top->eval();
        VerilatedVpi::callValueCbs();
    }
    size_t readId(std::istream& ins,bool array=false) const {
        size_t id;
        check(bool(ins>>id)&&id<pins.size()&&pins[id].array==array,"unknown signal");
        return id;
    }
    bool frame(std::ostringstream& out,bool full) {
        std::ostringstream body;
        size_t count=0;
        for(const auto id:watched) {
            const auto data=get(pins[id]);
            if(full||data!=prior[id]){
                body<<' '<<id<<' '<<data;prior[id]=data;count++;
            }
        }
        if(count||full)out<<"T "<<context.time()<<' '<<count<<body.str()<<'\n';
        bool triggered=false;
        for(const auto& [id,wanted]:stops) {
            const bool match=get(pins[id])==wanted;
            if(match&&!active[id]){
                out<<"B "<<id<<'\n';
                triggered=true;
            }
            active[id]=match;
        }
        return triggered;
    }
    std::string status() {
        return std::string("OK ")+std::to_string(context.time())+" "+(context.gotFinish()?"1\n":"0\n");
    }
    std::string command(std::string line) {
        std::istringstream stream(line);
        std::ostringstream out;
        std::string op;stream>>op;
        if(op=="catalog") {
            out<<"V 1 "<<context.timeprecision()<<' '<<pins.size()<<'\n';
            for(size_t id=0;id<pins.size();id++)out<<describe(id,pins[id]);
        }else if(op=="watch"){
            size_t count;check(bool(stream>>count)&&count<=pins.size(),"watch size");
            std::vector<size_t> names;
            for(size_t i=0;i<count;i++)names.push_back(readId(stream));
            watched.swap(names);prior.clear();frame(out,true);
        }else if(op=="snapshot"){
            frame(out,true);
        }else if(op=="memory"){
            auto id=readId(stream,true);int index;
            const Signal base=pins[id];
            check(bool(stream>>index)&&base.lo<=index&&index<=base.hi,"memory address out of range");
            auto name=base.name+"["+std::to_string(index)+"]";
            auto it=std::find_if(pins.begin(),pins.end(),[&](const Signal& s){return s.name==name;});
            if(it!=pins.end())out<<describe(it-pins.begin(),*it);
            else {
                vpiHandle word=vpi_handle_by_index(base.handle,index);
                check(word!=nullptr,"memory word unavailable");
                pins.push_back({name,word,base.bits,base.write,false,base.sign,false,index,index});
                out<<describe(pins.size()-1,pins.back());
            }
        }else if(op=="clock"){
            int id;uint64_t period;
            check(bool(stream>>id>>period)&&period>0,"invalid half period");
            check(id==-1||(id>=0&&static_cast<size_t>(id)<pins.size()&&pins[id].write&&!pins[id].array&&pins[id].bits==1),"invalid clock pin");
            clock=id;half=period;next=context.time()+half;
        }else if(op=="breaks"){
            size_t count;check(bool(stream>>count)&&count<=pins.size(),"breakpoint count");
            std::map<size_t,std::string> pending;
            for(size_t i=0;i<count;i++){
                auto id=readId(stream);std::string value;stream>>value;
                check(value.size()==pins[id].bits&&value.find_first_not_of("01")==std::string::npos,"invalid breakpoint");
                pending[id]=value;
            }
            stops.swap(pending);
            active.clear();
        }else if(op=="read"){
            const auto id=readId(stream);out<<"D "<<id<<' '<<get(pins[id])<<'\n';
        }else if(op=="write"||op=="force"||op=="release"){
            check(!context.gotFinish(),"simulation has finished");
            auto id=readId(stream);std::string value;stream>>value;
            put(pins[id],value,op=="force"?vpiForceFlag:op=="release"?vpiReleaseFlag:vpiNoDelay);
            eval();frame(out,false);
        }else if(op=="run"){
            uint64_t limit;
            check(bool(stream>>limit)&&limit>=context.time(),"invalid target time");
            for(int iter=0;iter<512&&context.time()<limit&&!context.gotFinish();iter++) {
                auto when=limit;
                if(clock>=0)when=std::min(when,next);
                if(top->eventsPending())when=std::min(when,static_cast<uint64_t>(top->nextTimeSlot()));
                check(when>context.time(),"non-advancing simulation");
                context.time(when);
                if(clock>=0&&when==next){
                    put(pins[clock],get(pins[clock])=="0"?"1":"0",vpiNoDelay);
                    next=when+half;
                }
                eval();
                if(frame(out,false)||out.tellp()>=524288)break;
            }
        }else throw std::runtime_error("unknown model operation");
        return out.str()+status();
    }
};
}

int main(int argc,char** argv) {
    const int fd=DW_DUP(1);
    if(fd<0||DW_DUP2(2,1)<0)return 2;
    FILE* pipe=DW_OPEN(fd,"wb");
    if(!pipe)return 2;
    Machine model(argc,argv);
    std::string line;
    while(std::getline(std::cin,line)&&line!="close") {
        std::string packet;
        try {packet=model.command(line);}
        catch(const std::exception& e){packet=std::string("ERR ")+e.what()+"\n";}
        if(std::fwrite(packet.data(),1,packet.size(),pipe)!=packet.size()||std::fflush(pipe))break;
    }
    std::fclose(pipe);
    return 0;
}
