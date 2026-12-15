#include "SwarmCCScene.h"
#include "Misc/DateTime.h"

namespace
{
double TaskNow(){return double(FDateTime::UtcNow().GetTicks()-FDateTime(1970,1,1).GetTicks())/ETimespan::TicksPerMillisecond;}
TSharedPtr<FJsonObject> O(){return MakeShared<FJsonObject>();}
TSharedPtr<FJsonValue> V(const TSharedPtr<FJsonObject>& J){return MakeShared<FJsonValueObject>(J);}
FString S(const TSharedPtr<FJsonObject>& J,const TCHAR* Key){FString Result;J->TryGetStringField(Key,Result);return Result;}
bool N(const TSharedPtr<FJsonObject>& J,const TCHAR* Key,double& Out,double Min,double Max)
{return J->HasTypedField<EJson::Number>(Key)&&J->TryGetNumberField(Key,Out)&&FMath::IsFinite(Out)&&Out>=Min&&Out<=Max;}
bool Active(const FString& Status){return Status==TEXT("running")||Status==TEXT("paused");}
bool Overlaps(const TArray<int32>& A,const TArray<int32>& B){for(int32 I:A)if(B.Contains(I))return true;return false;}
}

bool ASwarmCCScene::ReadTaskMembers(const TSharedPtr<FJsonObject>& J,TArray<int32>& Members,FString& Problem,bool AllowEmpty) const
{
    const TArray<TSharedPtr<FJsonValue>>* Items=nullptr;
    if(!J->TryGetArrayField(TEXT("vehicleIds"),Items)||Items->Num()>Vehicles.Num()||(!AllowEmpty&&Items->IsEmpty())){Problem=TEXT("vehicleIds must contain known, distinct aircraft");return false;}
    for(const auto& Item:*Items){FString Id;if(Item->Type!=EJson::String||!Item->TryGetString(Id)){Problem=TEXT("vehicleIds must be strings");return false;}int32 I=FindVehicle(Id);if(I==INDEX_NONE||Members.Contains(I)){Problem=TEXT("Unknown or duplicate aircraft");return false;}Members.Add(I);}return true;
}

bool ASwarmCCScene::ReadTaskRoute(const TSharedPtr<FJsonObject>& J,const TArray<int32>& Members,FString& PlanId,double& AppliedAt,double& Speed,TArray<FVector>& Route,FString& Problem) const
{
    PlanId=S(J,TEXT("planId"));const auto* Stored=Plans.Find(PlanId+TEXT(":apply"));
    if(!Stored||!N(J,TEXT("appliedAt"),AppliedAt,1,9e15)||FMath::Abs(AppliedAt-(*Stored)->GetNumberField(TEXT("updatedAt")))>.01){Problem=TEXT("Applied route version is missing or changed");return false;}
    if(!N(J,TEXT("speedMps"),Speed,1,20)){Problem=TEXT("Route speed must be 1-20 m/s");return false;}
    const auto& Points=(*Stored)->GetArrayField(TEXT("points"));if(Points.Num()<2){Problem=TEXT("An area is not a route; at least two applied waypoints are required");return false;}
    TSet<FString> Allowed;for(const auto& Item:(*Stored)->GetArrayField(TEXT("vehicleIds")))Allowed.Add(Item->AsString());
    for(int32 I:Members)if(!Allowed.Contains(Vehicles[I].Id)){Problem=TEXT("Route node members must be a subset of the applied plan members");return false;}
    for(const auto& Item:Points){auto Point=Item->AsObject();Route.Add(MapPoint(Point->GetNumberField(TEXT("mapX")),Point->GetNumberField(TEXT("mapY")),Point->GetNumberField(TEXT("aglM")))/100.);}return true;
}

bool ASwarmCCScene::ReadMissionNodes(const TSharedPtr<FJsonObject>& J,TArray<FSwarmMissionNode>& Nodes,FString& Problem) const
{
    const TArray<TSharedPtr<FJsonValue>>* Items=nullptr;
    if(!J->TryGetArrayField(TEXT("nodes"),Items)||Items->IsEmpty()||Items->Num()>32){Problem=TEXT("A mission needs 1-32 nodes");return false;}
    TMap<FString,int32> Index;
    for(const auto& Item:*Items)
    {
        const TSharedPtr<FJsonObject>* Node=nullptr;if(!Item->TryGetObject(Node)){Problem=TEXT("Invalid mission node");return false;}
        FSwarmMissionNode X;X.Id=S(*Node,TEXT("id"));X.Type=S(*Node,TEXT("type"));
        if(X.Id.IsEmpty()||X.Id.Len()>64||Index.Contains(X.Id)){Problem=TEXT("Node IDs must be nonempty and unique");return false;}
        if(X.Type!=TEXT("route")&&X.Type!=TEXT("hover")&&X.Type!=TEXT("returnHome")&&X.Type!=TEXT("gimbal")&&X.Type!=TEXT("wait")){Problem=TEXT("Unsupported node type");return false;}
        if(!ReadTaskMembers(*Node,X.Members,Problem,X.Type==TEXT("wait")))return false;
        const TArray<TSharedPtr<FJsonValue>>* Dependencies=nullptr;
        if(!(*Node)->TryGetArrayField(TEXT("dependsOn"),Dependencies)){Problem=TEXT("dependsOn must be an array");return false;}
        for(const auto& Dependency:*Dependencies){FString Id;if(Dependency->Type!=EJson::String||!Dependency->TryGetString(Id)||X.DependsOn.Contains(Id)){Problem=TEXT("Invalid or duplicate dependency");return false;}X.DependsOn.Add(Id);}
        if(X.Type==TEXT("route")&&!ReadTaskRoute(*Node,X.Members,X.PlanId,X.AppliedAt,X.SpeedMps,X.Route,Problem))return false;
        if(X.Type==TEXT("gimbal")&&(!N(*Node,TEXT("yawDeg"),X.Yaw,-180,180)||!N(*Node,TEXT("pitchDeg"),X.Pitch,-90,20)||!N(*Node,TEXT("fovDeg"),X.Fov,20,100))){Problem=TEXT("Gimbal node needs yaw -180..180, pitch -90..20 and FOV 20..100");return false;}
        if(X.Type==TEXT("wait")&&!N(*Node,TEXT("waitSeconds"),X.WaitSeconds,.1,3600)){Problem=TEXT("Wait duration must be 0.1-3600 seconds");return false;}
        X.WaitRemaining=X.WaitSeconds;Index.Add(X.Id,Nodes.Num());Nodes.Add(X);
    }
    const int32 Count=Nodes.Num();TArray<TArray<bool>> Reach;Reach.SetNum(Count);for(auto& Row:Reach)Row.Init(false,Count);
    for(int32 I=0;I<Count;I++)for(const auto& Dependency:Nodes[I].DependsOn){const int32* D=Index.Find(Dependency);if(!D){Problem=TEXT("Unknown dependency: ")+Dependency;return false;}Reach[I][*D]=true;}
    for(int32 K=0;K<Count;K++)for(int32 I=0;I<Count;I++)for(int32 D=0;D<Count;D++)Reach[I][D]=Reach[I][D]||(Reach[I][K]&&Reach[K][D]);
    for(int32 I=0;I<Count;I++)if(Reach[I][I]){Problem=TEXT("Mission dependencies contain a cycle");return false;}
    for(int32 I=0;I<Count;I++)for(int32 D=I+1;D<Count;D++)if(!Reach[I][D]&&!Reach[D][I]&&Overlaps(Nodes[I].Members,Nodes[D].Members)){Problem=TEXT("Parallel nodes share aircraft; add an explicit dependency");return false;}
    return true;
}

void ASwarmCCScene::StopMission(FSwarmMission& Mission,const FString& Status,const FString& Reason)
{
    Mission.Status=Status;Mission.UpdatedAt=TaskNow();
    for(auto& Node:Mission.Nodes)
    {
        if(Node.Status!=TEXT("completed"))for(int32 I:Node.Members)if(!Node.ExecutionId.IsEmpty()&&Vehicles[I].ExecutionId==Node.ExecutionId&&(Vehicles[I].TaskStatus==TEXT("executing")||Vehicles[I].TaskStatus==TEXT("paused")))SetTaskStatus(I,TEXT("stopped"));
        if(Node.Status==TEXT("running"))
        {
            Node.Status=TEXT("stopped");Node.Reason=Reason;
        }
        else if(Node.Status==TEXT("pending")){Node.Status=TEXT("blocked");Node.Reason=Reason;}
    }
}
void ASwarmCCScene::InterruptMissionsFor(const TArray<int32>& Members,const FString& Reason)
{
    for(auto& Pair:Missions)if(Active(Pair.Value.Status))for(const auto& Node:Pair.Value.Nodes)
        if(Overlaps(Node.Members,Members)){StopMission(Pair.Value,TEXT("stopped"),Reason);break;}
}

void ASwarmCCScene::HandleTaskCommand(const FString& Kind,const TSharedPtr<FJsonObject>& J,FString& Problem,FString& Code,bool& Accepted,TSharedPtr<FJsonObject>& Extra)
{
    Code=TEXT("TASK_INVALID");Extra=O();const FString Action=S(J,TEXT("action"));
    if(Kind==TEXT("groupCommand"))
    {
        if(Action==TEXT("preview"))
        {
            FSwarmGroupCommand Group;Group.Id=FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);Group.Operation=S(J,TEXT("operation"));Group.CreatedAt=TaskNow();
            if(Group.Operation!=TEXT("hover")&&Group.Operation!=TEXT("returnHome")&&Group.Operation!=TEXT("route")){Problem=TEXT("Supported group operations: hover, returnHome, route");return;}
            if(!ReadTaskMembers(J,Group.Members,Problem))return;
            if(Group.Operation==TEXT("route")&&!ReadTaskRoute(J,Group.Members,Group.PlanId,Group.AppliedAt,Group.SpeedMps,Group.Route,Problem))return;
            for(int32 I:Group.Members)Group.Results.Add(I,FSwarmGroupResult());
            Extra->SetStringField(TEXT("groupCommandId"),Group.Id);GroupCommands.Add(Group.Id,Group);return;
        }
        auto* Group=GroupCommands.Find(S(J,TEXT("groupCommandId")));
        if(!Group){Problem=TEXT("Unknown group command preview");return;}
        Extra->SetStringField(TEXT("groupCommandId"),Group->Id);
        if(Action==TEXT("cancel")){if(Group->Status!=TEXT("preview")){Problem=TEXT("Only an unconfirmed preview can be cancelled");return;}Group->Status=TEXT("cancelled");return;}
        if(Action!=TEXT("confirm")&&Action!=TEXT("retry")){Problem=TEXT("Unknown group command action");return;}
        if(Group->Status==TEXT("cancelled")){Problem=TEXT("This preview was cancelled");return;}
        // A second confirm never repeats successful effects, even with a new request ID.
        if(Action==TEXT("confirm")&&Group->ConfirmedAt>0)return;
        if(Action==TEXT("retry")&&Group->ConfirmedAt<=0){Problem=TEXT("Confirm the preview before retrying");return;}
        if(!Running&&Group->Operation!=TEXT("hover")){Problem=TEXT("Resume simulation before executing group movement");return;}
        TArray<int32> Attempts;for(int32 I:Group->Members)if(Action==TEXT("confirm")||Group->Results[I].Status==TEXT("failed"))Attempts.Add(I);
        if(Attempts.IsEmpty()){Problem=TEXT("No failed members to retry");return;}
        TArray<int32> Executable;for(int32 I:Attempts)if(Vehicles[I].Connected)Executable.Add(I);
        InterruptMissionsFor(Executable,TEXT("Replaced by an explicitly confirmed group command"));
        Group->ConfirmedAt=TaskNow();
        for(int32 I:Attempts)
        {
            auto& Result=Group->Results[I];Result=FSwarmGroupResult();
            if(!Vehicles[I].Connected){Result.Status=TEXT("failed");Result.Reason=TEXT("链路不可用，未执行；恢复后可只重试失败成员");continue;}
            if(ManualControl.VehicleIndex==I)ReleaseManual();
            if(Group->Operation==TEXT("hover")){SetTaskStatus(I,TEXT("stopped"));Result.Status=TEXT("completed");Result.ProgressPct=100;}
            else{Result.ExecutionId=StartExecution(Group->Operation,Group->PlanId,Group->AppliedAt,{I},Group->Route,Group->Operation==TEXT("returnHome")?8:Group->SpeedMps);Result.Status=TEXT("executing");Accepted=true;}
        }
        Group->Status=TEXT("executing");UpdateTasks(0);return;
    }
    const FString Id=S(J,TEXT("missionId"));if(Id.IsEmpty()||Id.Len()>80){Problem=TEXT("missionId required (1-80 characters)");return;}
    if(Action==TEXT("validate")||Action==TEXT("save"))
    {
        TArray<FSwarmMissionNode> Nodes;if(!ReadMissionNodes(J,Nodes,Problem))return;
        Extra->SetBoolField(TEXT("valid"),true);Extra->SetStringField(TEXT("missionId"),Id);
        if(Action==TEXT("validate"))return;
        auto* Existing=Missions.Find(Id);if(Existing&&Active(Existing->Status)){Problem=TEXT("Stop the active mission before editing its snapshot");return;}
        FSwarmMission Mission;if(Existing)Mission=*Existing;Mission.Id=Id;Mission.Name=S(J,TEXT("name"));Mission.Revision++;Mission.Nodes=Nodes;Mission.Status=TEXT("draft");Mission.StartedAt=0;Mission.UpdatedAt=TaskNow();Mission.Versions.Add(Mission.Revision,Nodes);
        Extra->SetNumberField(TEXT("revision"),Mission.Revision);Missions.Add(Id,Mission);return;
    }
    auto* Mission=Missions.Find(Id);if(!Mission){Problem=TEXT("Save and validate the mission first");return;}
    Extra->SetStringField(TEXT("missionId"),Id);Extra->SetNumberField(TEXT("revision"),Mission->Revision);
    if(Action==TEXT("start"))
    {
        double Revision;if(!N(J,TEXT("revision"),Revision,1,1e9)||Revision!=Mission->Revision){Problem=TEXT("Mission revision changed; inspect the saved snapshot");return;}
        if(Active(Mission->Status)){Problem=TEXT("Mission is already active; it was not restarted");return;}
        if(!Running){Problem=TEXT("Simulation is paused");return;}
        TArray<int32> Members;for(const auto& Node:Mission->Nodes)for(int32 I:Node.Members)Members.AddUnique(I);
        if(!ManualControl.Id.IsEmpty()&&Members.Contains(ManualControl.VehicleIndex)){Problem=TEXT("Release manual control before starting the mission");return;}
        for(const auto& Pair:Missions)if(Pair.Key!=Id&&Active(Pair.Value.Status))for(const auto& Node:Pair.Value.Nodes)if(Overlaps(Members,Node.Members)){Problem=TEXT("Another active mission owns one or more selected aircraft");return;}
        for(int32 I:Members)if(Vehicles[I].TaskStatus==TEXT("executing")||Vehicles[I].TaskStatus==TEXT("paused"))SetTaskStatus(I,TEXT("stopped"));
        Mission->Nodes=Mission->Versions[Mission->Revision];Mission->StartedAt=TaskNow();Mission->UpdatedAt=Mission->StartedAt;Mission->Status=TEXT("running");Accepted=true;return;
    }
    if(!Active(Mission->Status)){Problem=TEXT("Mission is not active");return;}
    if(Action==TEXT("pause"))
    {
        Mission->Status=TEXT("paused");for(auto& Node:Mission->Nodes)if(Node.Status==TEXT("running"))for(int32 I:Node.Members)if(!Node.ExecutionId.IsEmpty()&&Vehicles[I].ExecutionId==Node.ExecutionId&&Vehicles[I].TaskStatus==TEXT("executing"))SetTaskStatus(I,TEXT("paused"));
    }
    else if(Action==TEXT("resume"))
    {
        if(!Running){Problem=TEXT("Simulation is paused");return;}
        for(const auto& Node:Mission->Nodes)if(Node.Status==TEXT("running"))for(int32 I:Node.Members)if(!Vehicles[I].Connected){Problem=TEXT("A running-node aircraft is offline");return;}
        for(auto& Node:Mission->Nodes)if(Node.Status==TEXT("running"))for(int32 I:Node.Members)if(!Node.ExecutionId.IsEmpty()&&Vehicles[I].ExecutionId==Node.ExecutionId&&Vehicles[I].TaskStatus==TEXT("paused")){Vehicles[I].TaskStatus=TEXT("executing");Vehicles[I].FlightState=Node.Type;UpdateExecutionMember(I);}
        Mission->Status=TEXT("running");Accepted=true;
    }
    else if(Action==TEXT("stop"))StopMission(*Mission,TEXT("stopped"),TEXT("用户停止任务，后续节点不再执行"));
    else{Problem=TEXT("Unknown mission action");return;}
    Mission->UpdatedAt=TaskNow();
}

void ASwarmCCScene::UpdateTasks(float Dt)
{
    for(auto& Pair:GroupCommands)
    {
        auto& Group=Pair.Value;if(Group.ConfirmedAt<=0)continue;int32 Completed=0,Failed=0,Executing=0;
        for(int32 I:Group.Members)
        {
            auto& Result=Group.Results[I];
            if(Result.Status==TEXT("executing"))
            {
                const auto* Execution=Executions.Find(Result.ExecutionId);const auto* Member=Execution?Execution->Results.Find(I):nullptr;
                if(!Vehicles[I].Connected||Vehicles[I].ExecutionId!=Result.ExecutionId||!Member||Member->Status==TEXT("stopped")||Member->Status==TEXT("failed"))
                {if(Vehicles[I].ExecutionId==Result.ExecutionId)SetTaskStatus(I,TEXT("stopped"));Result.Status=TEXT("failed");Result.Reason=TEXT("成员失联或执行被其他操作中断");}
                else{Result.ProgressPct=Member->ProgressPct;if(Member->Status==TEXT("completed")){Result.Status=TEXT("completed");Result.ProgressPct=100;}}
            }
            Completed+=Result.Status==TEXT("completed");Failed+=Result.Status==TEXT("failed");Executing+=Result.Status==TEXT("executing");
        }
        Group.Status=Executing?TEXT("executing"):Failed?(Completed?TEXT("partial"):TEXT("failed")):TEXT("completed");
    }
    for(auto& Pair:Missions)
    {
        auto& Mission=Pair.Value;if(Mission.Status!=TEXT("running"))continue;
        // Simulation pause also pauses the mission clock and node dispatch.
        if(!Running)continue;bool Failed=false;
        for(auto& Node:Mission.Nodes)
        {
            if(Node.Status!=TEXT("running"))continue;
            if(Node.Type==TEXT("wait")){Node.WaitRemaining=FMath::Max(0.,Node.WaitRemaining-FMath::Max(0.f,Dt));Node.ProgressPct=100*(1-Node.WaitRemaining/Node.WaitSeconds);if(Node.WaitRemaining<=0)Node.Status=TEXT("completed");continue;}
            const auto* Execution=Executions.Find(Node.ExecutionId);bool Complete=true;double Progress=0;
            for(int32 I:Node.Members)
            {
                const auto* Member=Execution?Execution->Results.Find(I):nullptr;
                if(!Vehicles[I].Connected||Vehicles[I].ExecutionId!=Node.ExecutionId||!Member||Member->Status==TEXT("stopped")||Member->Status==TEXT("failed"))
                {Node.Status=TEXT("failed");Node.Reason=TEXT("节点成员失联或执行被中断，后续节点已阻塞");Failed=true;break;}
                Complete&=Member->Status==TEXT("completed");Progress+=Member->ProgressPct;
            }
            Node.ProgressPct=Node.Members.Num()?Progress/Node.Members.Num():0;if(!Failed&&Complete){Node.Status=TEXT("completed");Node.ProgressPct=100;}
        }
        if(Failed){StopMission(Mission,TEXT("failed"),TEXT("前序节点失败，未继续执行"));continue;}
        // At most one dispatch pass per frame; dependency completion, never timer guesses, unlocks a node.
        for(auto& Node:Mission.Nodes)
        {
            if(Node.Status!=TEXT("pending"))continue;bool Ready=true;
            for(const auto& Dependency:Node.DependsOn){const auto* Before=Mission.Nodes.FindByPredicate([&](const FSwarmMissionNode& X){return X.Id==Dependency;});Ready&=Before&&Before->Status==TEXT("completed");}
            if(!Ready)continue;
            for(int32 I:Node.Members)if(!Vehicles[I].Connected){Node.Status=TEXT("failed");Node.Reason=TEXT("节点启动前链路不可用，未下发");Failed=true;break;}
            if(Failed)break;
            Node.Status=TEXT("running");
            if(Node.Type==TEXT("wait"))Node.WaitRemaining=Node.WaitSeconds;
            else if(Node.Type==TEXT("route")||Node.Type==TEXT("returnHome"))Node.ExecutionId=StartExecution(Node.Type,Node.PlanId,Node.AppliedAt,Node.Members,Node.Route,Node.Type==TEXT("returnHome")?8:Node.SpeedMps);
            else
            {
                for(int32 I:Node.Members){if(Node.Type==TEXT("hover"))SetTaskStatus(I,TEXT("stopped"));else{Vehicles[I].GimbalYaw=Node.Yaw;Vehicles[I].GimbalPitch=Node.Pitch;Vehicles[I].Fov=Node.Fov;}}
                Node.Status=TEXT("completed");Node.ProgressPct=100;
            }
        }
        if(Failed){StopMission(Mission,TEXT("failed"),TEXT("节点启动失败，后续节点已阻塞"));continue;}
        bool Complete=true;for(const auto& Node:Mission.Nodes)Complete&=Node.Status==TEXT("completed");if(Complete){Mission.Status=TEXT("completed");Mission.UpdatedAt=TaskNow();}
    }
}

void ASwarmCCScene::AppendTaskState(const TSharedPtr<FJsonObject>& State) const
{
    auto IDs=[&](const TArray<int32>& Members){TArray<TSharedPtr<FJsonValue>> Result;for(int32 I:Members)Result.Add(MakeShared<FJsonValueString>(Vehicles[I].Id));return Result;};
    TArray<TSharedPtr<FJsonValue>> Groups;
    for(const auto& Pair:GroupCommands)
    {
        const auto& G=Pair.Value;auto J=O();J->SetStringField(TEXT("groupCommandId"),G.Id);J->SetStringField(TEXT("operation"),G.Operation);J->SetStringField(TEXT("status"),G.Status);J->SetArrayField(TEXT("vehicleIds"),IDs(G.Members));J->SetNumberField(TEXT("createdAt"),G.CreatedAt);J->SetNumberField(TEXT("confirmedAt"),G.ConfirmedAt);J->SetStringField(TEXT("planId"),G.PlanId);J->SetNumberField(TEXT("appliedAt"),G.AppliedAt);J->SetNumberField(TEXT("speedMps"),G.SpeedMps);
        TArray<TSharedPtr<FJsonValue>> Results;for(int32 I:G.Members){const auto& R=G.Results[I];auto Q=O();Q->SetStringField(TEXT("vehicleId"),Vehicles[I].Id);Q->SetStringField(TEXT("status"),R.Status);Q->SetStringField(TEXT("reason"),R.Reason);Q->SetStringField(TEXT("executionId"),R.ExecutionId);Q->SetNumberField(TEXT("progressPct"),R.ProgressPct);Q->SetBoolField(TEXT("connected"),Vehicles[I].Connected);Results.Add(V(Q));}J->SetArrayField(TEXT("results"),Results);Groups.Add(V(J));
    }
    State->SetArrayField(TEXT("groupCommands"),Groups);
    TArray<TSharedPtr<FJsonValue>> MissionRows;
    for(const auto& Pair:Missions)
    {
        const auto& M=Pair.Value;auto J=O();J->SetStringField(TEXT("missionId"),M.Id);J->SetStringField(TEXT("name"),M.Name);J->SetNumberField(TEXT("revision"),M.Revision);J->SetStringField(TEXT("status"),M.Status);J->SetNumberField(TEXT("startedAt"),M.StartedAt);J->SetNumberField(TEXT("updatedAt"),M.UpdatedAt);
        TArray<TSharedPtr<FJsonValue>> Nodes;
        for(const auto& Node:M.Nodes)
        {
            auto Q=O();Q->SetStringField(TEXT("id"),Node.Id);Q->SetStringField(TEXT("type"),Node.Type);Q->SetArrayField(TEXT("vehicleIds"),IDs(Node.Members));TArray<TSharedPtr<FJsonValue>> Dependencies;for(const auto& D:Node.DependsOn)Dependencies.Add(MakeShared<FJsonValueString>(D));Q->SetArrayField(TEXT("dependsOn"),Dependencies);
            Q->SetStringField(TEXT("status"),Node.Status);Q->SetStringField(TEXT("reason"),Node.Reason);Q->SetStringField(TEXT("executionId"),Node.ExecutionId);Q->SetNumberField(TEXT("progressPct"),Node.ProgressPct);Q->SetStringField(TEXT("planId"),Node.PlanId);Q->SetNumberField(TEXT("appliedAt"),Node.AppliedAt);Q->SetNumberField(TEXT("speedMps"),Node.SpeedMps);Q->SetNumberField(TEXT("yawDeg"),Node.Yaw);Q->SetNumberField(TEXT("pitchDeg"),Node.Pitch);Q->SetNumberField(TEXT("fovDeg"),Node.Fov);Q->SetNumberField(TEXT("waitSeconds"),Node.WaitSeconds);Q->SetNumberField(TEXT("waitRemaining"),Node.WaitRemaining);Nodes.Add(V(Q));
        }
        J->SetArrayField(TEXT("nodes"),Nodes);TArray<TSharedPtr<FJsonValue>> Versions;TArray<int32> Keys;M.Versions.GetKeys(Keys);Keys.Sort();for(int32 Revision:Keys)Versions.Add(MakeShared<FJsonValueNumber>(Revision));J->SetArrayField(TEXT("savedVersions"),Versions);MissionRows.Add(V(J));
    }
    State->SetArrayField(TEXT("missions"),MissionRows);
}

TArray<FString> ASwarmCCScene::CoreTaskHudLines() const
{
    TArray<FString> Lines;const FSwarmGroupCommand* Latest=nullptr;
    for(const auto& Pair:GroupCommands)if(Pair.Value.Status!=TEXT("cancelled")&&(!Latest||Pair.Value.CreatedAt>Latest->CreatedAt))Latest=&Pair.Value;
    if(Latest)
    {
        const FString Name=Latest->Operation==TEXT("hover")?TEXT("悬停"):Latest->Operation==TEXT("returnHome")?TEXT("返航"):TEXT("执行航线");
        int32 Complete=0,Failed=0;for(const auto& Pair:Latest->Results){Complete+=Pair.Value.Status==TEXT("completed");Failed+=Pair.Value.Status==TEXT("failed");}
        Lines.Add(FString::Printf(TEXT("群控 %s · 冻结对象 %d 架"),*Name,Latest->Members.Num()));
        Lines.Add(Latest->Status==TEXT("preview")?TEXT("待主屏确认 · 尚未执行"):FString::Printf(TEXT("完成 %d / 失败 %d · %s"),Complete,Failed,*Latest->Status));
    }
    const FSwarmMission* Task=nullptr;for(const auto& Pair:Missions)if(!Task||Pair.Value.UpdatedAt>Task->UpdatedAt)Task=&Pair.Value;
    if(Task)
    {
        int32 Complete=0;for(const auto& Node:Task->Nodes)Complete+=Node.Status==TEXT("completed");
        Lines.Add(FString::Printf(TEXT("任务 %s · V%d · %s"),*Task->Name,Task->Revision,*Task->Status));
        Lines.Add(FString::Printf(TEXT("完成 %d / %d 节点 · 实际 UE 回读"),Complete,Task->Nodes.Num()));
    }
    return Lines;
}
